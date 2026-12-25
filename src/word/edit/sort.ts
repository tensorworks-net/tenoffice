// Sorting the rows of a table, or paragraphs.
import { applyAll, type Op, type Path } from '../../core/document/op.ts';
import { sliceText, toDelta } from '../../core/text/delta.ts';
import { edited, isMarker, mapSelection, paragraphsIn, select, textOf, type Insertion, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { isParagraph, plainText } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { rangesOf, selectCells, selectedCells } from './cells.ts';

export interface SortKey {
  readonly column?: number;                // of the table; in text, of what tabs separate. Default 0
  readonly type?: 'text' | 'number' | 'date';
  readonly descending?: boolean;
}
export interface SortOptions {
  readonly header?: boolean;               // the first row, or paragraph, stays where it is
  readonly matchCase?: boolean;
  readonly language?: string;
}

// Sorts the selected rows, or the whole table if only one is selected. Not if there are merged cells in it.
// Outside of tables, the paragraphs.
export function sort(document: WordDocument, selection: TextSelection, keys: readonly SortKey[], options: SortOptions = {}): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells) return sortParagraphs(document, selection, keys, options);
  const { path, table, grid, rect } = cells;
  const [from, to] = rect.bottom - rect.top > 1 ? [rect.top, rect.bottom] : [0, table.rows.length], first = from + (options.header ? 1 : 0);
  if (grid.slice(first, to).some((row) => row.some(({ rows }) => rows !== 1))) return { ops: [], selection };
  const values = table.rows.slice(first, to).map((row, r) => keys.map(({ column = 0 }) => {
    const cell = grid[first + r]!.findIndex((place) => column >= place.column && column < place.column + place.span);
    return cell < 0 ? '' : plainText(row.cells[cell]!.content);
  }));
  const ops = moves([...path, 'rows'], first, order(values, keys, options));
  // Selected cells are the same places afterwards, with others in them. What is selected otherwise goes with its row.
  const areCells = cells.several && [selection.anchor, selection.focus].every((end) => end.path.length > path.length);
  return { ops, selection: (areCells && selectCells(applyAll(document, ops), path, rect)) || mapSelection(selection, ops) };
}

function sortParagraphs(document: WordDocument, selection: TextSelection, keys: readonly SortKey[], options: SortOptions): TextEdit {
  const [range] = rangesOf(document, selection);
  if (!range) return { ops: [], selection };
  const { path } = range, text = textOf(document, path), all = [...paragraphsIn(text, range.from, range.to)].slice(options.header ? 1 : 0);
  // What spans paragraphs, or ends a section, cannot be put elsewhere.
  const fixed = all.some(({ paragraph, index }, i) => paragraph.open || paragraph.props.section !== undefined || paragraph.content.some(({ embed }) => embed && isMarker(embed)) || index !== all[0]!.index + i);
  if (all.length < 2 || fixed || !isParagraph(text.blocks[all.at(-1)!.index])) return { ops: [], selection };
  const values = all.map(({ paragraph }) => keys.map(({ column = 0 }) => plainText({ blocks: [paragraph] }).split('\t')[column] ?? ''));
  const sorted = order(values, keys, options), stay = longestRise(sorted);
  // Those that keep their order stay; the others are taken out and put in where they belong.
  const start = all[0]!.start, end = all.at(-1)!.end, gone = sorted.filter((_, i) => !stay.has(i));
  const insertions = new Map<number, Insertion[]>();
  let at = start;
  for (const [i, index] of sorted.entries()) {
    const { start: from, end: to } = all[index]!;
    if (stay.has(i)) at = to;
    else insertions.set(at, [...(insertions.get(at) ?? []), ...(toDelta(sliceText(text, from, to)) as Insertion[])]);
  }
  const ops = edited(path, [...[...insertions].map(([at, insert]) => ({ at, insert })), ...gone.map((index) => ({ at: all[index]!.start, delete: all[index]!.end - all[index]!.start }))]);
  return { ops, selection: ops.length ? select(path, start, end - 1) : selection };
}

// ---- in which order ----

const NUMBER = /(?:[-−(]\s{0,9})?(?:[^\d\s,.]\s{0,9})?(?:\d[\d.,\s' ]*\d|\d)/;

function numberIn(text: string): number {
  const found = NUMBER.exec(text)?.[0];
  if (!found) return NaN;
  const digits = found.replace(/[^\d.,]/g, ''), decimal = /[.,](?=\d{1,2}$|\d{4,}$)/.exec(digits)?.index ?? -1;
  const value = Number(decimal < 0 ? digits.replace(/[.,]/g, '') : `${digits.slice(0, decimal).replace(/[.,]/g, '')}.${digits.slice(decimal + 1)}`);
  return /^[-−(]/.test(found) ? -value : value;
}

// The places in sorted order: equal ones as they are, those without a value at the end.
function order(values: readonly (readonly string[])[], keys: readonly SortKey[], { matchCase, language }: SortOptions): number[] {
  const collator = new Intl.Collator(language, { numeric: false, sensitivity: matchCase ? 'variant' : 'accent' });
  const read = values.map((row) => row.map((text, k) => {
    const { type = 'text' } = keys[k]!;
    return type === 'text' ? text.trim() : type === 'number' ? numberIn(text) : Date.parse(text);
  }));
  const compare = (a: string | number, b: string | number): number => (typeof a === 'string' ? collator.compare(a, b as string) : a - (b as number));
  const isNone = (value: string | number): boolean => value === '' || Number.isNaN(value);
  return values.map((_, i) => i).sort((a, b) => {
    for (const [k, { descending }] of keys.entries()) {
      const one = read[a]![k]!, other = read[b]![k]!;
      if (isNone(one) || isNone(other)) {
        if (isNone(one) !== isNone(other)) return isNone(one) ? 1 : -1;
        continue;
      }
      const result = compare(one, other);
      if (result) return descending ? -result : result;
    }
    return a - b;
  });
}

// The fewest moves that put a list in this order: all but the longest run of those that are in order already.
export function moves(path: Path, first: number, sorted: readonly number[]): Op[] {
  const stay = longestRise(sorted), now = sorted.map((_, i) => i), ops: Op[] = [];
  // From the front on, everything before `i` is in place as far as the order goes.
  for (const [i, item] of sorted.entries()) {
    if (stay.has(i)) continue;
    const from = now.indexOf(item);
    now.splice(from, 1);
    const to = i === 0 ? 0 : now.indexOf(sorted[i - 1]!) + 1;
    now.splice(to, 0, item);
    if (from !== to) ops.push({ path, move: first + from, count: 1, to: first + to });
  }
  return ops;
}

// The places in a list of a longest part of it that rises.
function longestRise(list: readonly number[]): ReadonlySet<number> {
  const ends: number[] = [], before: number[] = []; // the places where the best rise of each length ends
  for (const [i, value] of list.entries()) {
    let low = 0, high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[ends[middle]!]! < value) low = middle + 1;
      else high = middle;
    }
    before[i] = low ? ends[low - 1]! : -1;
    ends[low] = i;
  }
  const places = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]!) places.add(i);
  return places;
}
