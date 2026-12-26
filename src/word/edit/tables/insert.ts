// Tables come and go: new ones, text made into one, and one made into text again.
import { applyAll, get, type Path } from '../../../core/document/op.ts';
import { maxOf } from '../../../core/lists.ts';
import {
  caret, deletion, deltaOf, edited, isUnmarkedEnd, markersIn, newMark, omit, paragraphEnd, paragraphsIn, rangeOf, settle, textOf, textProblems, endedItems,
  type Insertion, type Splice, type TextEdit, type TextSelection,
} from '../../../core/text/edit/index.ts';
import { applyDelta, sliceText } from '../../../core/text/delta.ts';
import { blockStarts, embedAt, isParagraph, richText, type Paragraph, type RichText } from '../../../core/text/text.ts';
import type { SectionProps, Table, TableProps, WordDocument } from '../../model.ts';
import { sectionOf } from '../../model.ts';
import { cellsAround, selectedCells } from '../cells.ts';
import { isInLine, isNested } from '../check.ts';
import { builtInStyle } from '../context.ts';
import { nothing } from '../text.ts';
import { insertEmbed, whole } from '../whole.ts';
import { inCell, widthBetween } from './parts.ts';
import { gridCells } from '../../layout/grid.ts';

const LOOK: TableProps = { width: 'auto', look: { firstRow: true, firstColumn: true, bandedRows: true } };

// How much room there is for something in the text at a path.
export function roomAt(document: WordDocument, path: Path, offset: number): number {
  const cell = cellsAround(document, path)[0];
  if (cell) {
    const table = get(document, cell.table) as Table, { column, span } = gridCells(table)[cell.row]![cell.cell]!;
    const { start = 5.4, end = 5.4 } = table.props.cellMargins ?? {};
    return Math.max(10, widthBetween(table, column, column + span) - start - end);
  }
  const { width, marginLeft, marginRight, gutter = 0, columns } = sectionAt(document, path, offset);
  const all = width - marginLeft - marginRight - gutter, count = columns?.widths ? 1 : columns?.count ?? 1;
  return columns?.widths?.[0]?.width ?? Math.max(10, (all - (columns?.gap ?? 0) * (count - 1)) / count);
}

export function sectionAt(document: WordDocument, path: Path, offset: number): SectionProps {
  if (path[0] !== 'body') return document.section;
  const at = path.length === 1 ? offset : path[1] as number;
  for (const { paragraph, end } of paragraphsIn(document.body, at, Infinity)) {
    const section = end > at ? sectionOf(paragraph.props) : undefined;
    if (section) return section;
  }
  return document.section;
}

export function insertTable(document: WordDocument, selection: TextSelection, rows: number, columns: number, props: TableProps = {}): TextEdit {
  const { path, from } = rangeOf(document, selection), width = roomAt(document, path, from) / columns;
  if (isInLine(document, path)) return nothing(selection);
  const style = props.style === undefined ? builtInStyle(document, 'TableGrid') : { id: props.style, ops: [] };
  const table: Table = {
    type: 'table', block: true, props: { style: style.id, ...LOOK, ...props }, columns: Array<number>(columns).fill(width),
    rows: Array.from({ length: rows }, () => ({ props: {}, cells: Array.from({ length: columns }, () => ({ props: { width }, content: richText() })) })),
  };
  const { ops } = insertEmbed(document, selection, table), { blocks } = textOf(applyAll(document, ops), path);
  return { ops: [...style.ops, ...ops], selection: inCell([...path, blockStarts({ blocks })[blocks.indexOf(table)]!], 0, 0) };
}

export function deleteTable(document: WordDocument, selection: TextSelection): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells) return nothing(selection);
  const path = cells.path.slice(0, -1), at = cells.path.at(-1) as number, text = textOf(document, path);
  const splices = deletion(text, at, at + 1);
  return whole(document, { ops: edited(path, splices), selection: caretAfter(path, text, splices, at) });
}

// Takes a table apart above the selected row, with a paragraph between the two, where the caret goes.
export function splitTable(document: WordDocument, selection: TextSelection): TextEdit {
  const cells = selectedCells(document, selection), top = cells?.rect.top;
  if (!cells || !top || cells.grid[top]!.some(({ rows }) => rows === 0)) return nothing(selection);
  const { path, table } = cells, holder = path.slice(0, -1), at = path.at(-1) as number, second: Table = { ...table, rows: table.rows.slice(top) };
  return {
    ops: [{ path: [...path, 'rows'], at: top, remove: table.rows.length - top, insert: [] }, ...edited(holder, [{ at: at + 1, insert: [{ insert: '\n' }, { insert: second }] }])],
    selection: caret(holder, at + 1),
  };
}

function caretAfter(path: Path, text: RichText, splices: readonly Splice[], at: number): TextSelection {
  const offset = settle(applyDelta(text, deltaOf(splices)), at) ?? 0;
  return { anchor: { path, offset }, focus: { path, offset } };
}

// ---- text to table ----

export interface FromText {
  readonly separator?: string;             // between cells: a tab if not said. '\n': every paragraph is a cell
  readonly columns?: number;               // default: as many as the longest row has, or with '\n' one
}

export function textToTable(document: WordDocument, selection: TextSelection, { separator = '\t', columns }: FromText = {}): TextEdit {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path);
  const paragraphs = [...paragraphsIn(text, from, to)], first = paragraphs[0], last = paragraphs.at(-1);
  if (!first || !last || last.index - first.index !== paragraphs.length - 1 || isInLine(document, path)) return nothing(selection);
  let rows = separator === '\n' ? inRows(paragraphs.map(({ start, end }) => tidy(sliceText(text, start, end))), columns ?? 1)
    : paragraphs.map(({ start, end, paragraph }) => divided(tidy(sliceText(text, start, end)), separator, paragraph));
  const count = columns ?? maxOf(rows.map((row) => row.length)), width = roomAt(document, path, from) / count;
  rows = rows.flatMap((row) => inRows(row, count));
  const style = builtInStyle(document, 'TableGrid');
  const table: Table = {
    type: 'table', block: true, props: { style: style.id, ...LOOK }, columns: Array<number>(count).fill(width),
    rows: rows.map((row) => ({ props: {}, cells: Array.from({ length: count }, (_, i) => ({ props: { width }, content: row[i] ?? richText() })) })),
  };
  // Tables next to each other would be one, and after the last one there has to be a paragraph.
  const before = text.blocks[first.index - 1], after = text.blocks[last.index + 1], blank: Insertion = { insert: '\n' }, section = last.paragraph.props.section;
  const lead = before && !isParagraph(before) && before.type === 'table';
  const tail = section !== undefined ? [{ ...blank, paragraph: { section } }] : !after || !isParagraph(after) ? [blank] : [];
  const inside = (offset: number): boolean => offset >= first.start && offset < last.end;
  const halves = markersIn(text).pairs.flatMap(({ start, end, embed }) => (isNested(embed) && inside(start) !== inside(end) ? [{ at: inside(start) ? end : start, delete: 1 }] : []));
  const ops = edited(path, [...halves, { at: first.start, delete: last.end - first.start }, { at: first.start, insert: [...(lead ? [blank] : []), { insert: table }, ...tail] }]);
  return { untracked: true, ops: [...style.ops, ...ops], selection: inCell([...path, first.start + (lead ? 1 : 0) - halves.filter(({ at }) => at < first.start).length], 0, 0) };
}

const inRows = (cells: readonly RichText[], columns: number): RichText[][] =>
  Array.from({ length: Math.ceil(cells.length / columns) }, (_, row) => cells.slice(row * columns, (row + 1) * columns));

// A part of a text that is to be one of its own: without halves of fields and controls, and no end of a section.
function tidy(text: RichText): RichText {
  const wrong = [...textProblems(text)].filter(({ message, offset }) => !message.endsWith('other half') || isNested(embedAt(text, offset)!));
  const fixed = applyDelta(text, deltaOf(wrong.flatMap(({ fix }) => fix)));
  return { blocks: fixed.blocks.map((block) => (isParagraph(block) && block.props.section !== undefined ? { ...block, props: omit(block.props, 'section') } : block)) };
}

// A paragraph taken apart at each separator.
function divided(text: RichText, separator: string, like: Paragraph): RichText[] {
  const parts: RichText[] = [], letters = (text.blocks[0] as Paragraph).content.map(({ text }) => text ?? '\ufffc').join('');
  const mark: Insertion = { insert: '\n', props: like.mark ?? {}, paragraph: omit(like.props, 'section') };
  let from = 0;
  for (let at = letters.indexOf(separator); at >= 0; at = letters.indexOf(separator, from)) {
    parts.push(tidy(applyDelta(sliceText(text, from, at), [{ retain: at - from }, mark])));
    from = at + separator.length;
  }
  return [...parts, tidy(sliceText(text, from, paragraphEnd(text, 0) + 1))];
}

// ---- table to text ----

// The rows become paragraphs with this between the cells; with '\n' every cell keeps its own.
export function tableToText(document: WordDocument, selection: TextSelection, separator = '\t'): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells) return nothing(selection);
  const path = cells.path.slice(0, -1), at = cells.path.at(-1) as number, insert: Insertion[] = isUnmarkedEnd(textOf(document, path), at) ? [newMark()] : [];
  for (const [row, places] of cells.grid.entries()) {
    const shown = cells.table.rows[row]!.cells.filter((_, i) => places[i]!.rows > 0);
    for (const [i, { content }] of shown.entries()) {
      const items = endedItems(content);
      const next = shown[i + 1]?.content.blocks[0]; // what begins with a table cannot go on in the same paragraph
      if (separator !== '\n' && next && isParagraph(next) && items.at(-1)?.insert === '\n') items[items.length - 1] = { insert: separator };
      insert.push(...items);
    }
  }
  return whole(document, { untracked: true, ops: edited(path, [{ at, delete: 1 }, { at, insert }]), selection: caret(path, at) });
}

