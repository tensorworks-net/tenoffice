// The numbers and bullets of a text's lists, in the order of the document. Every list definition has a counter for each of
// its nine levels, which the lists made from it share; a list that says where to start does so when it is first met.
import { entryOf } from '../../core/entries.ts';
import { isMarker } from '../../core/text/edit/markers.ts';
import { isParagraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { gridCells } from '../layout/grid.ts';
import { sectionOf, type ListDefinition, type ListLevel, type Table, type TableRow, type WordDocument } from '../model.ts';
import { formatNumber } from './number-format.ts';
import { listNumber } from './sequences.ts';
import { AutoNumbers, numberFields, placeOf, type NumberField, type Place } from './number-fields.ts';
import { listOf } from './paragraph.ts';
import { retyped } from './retyped.ts';
import { definitionOf, ownStart, styleSheet, type StyleSheet } from './styles.ts';

export interface Label {
  readonly text: string;                   // '1.2)', or the bullet. Empty if the level shows nothing
  readonly picture?: string;               // a picture bullet: id of the media
  readonly list: string;
  readonly level: ListLevel;
  readonly numbers: readonly number[];     // of this level and those above it
  readonly under?: Label;                  // of the paragraph it belongs to, on a level above. Levels may be left out
}

// The labels of a text by the index of the block. Of a table: by row and cell.
export interface TextLabels {
  readonly paragraphs: ReadonlyMap<number, Label>;
  // What fields say that number (LISTNUM, AUTONUM…): by the paragraph, and the index in its content where the field starts.
  readonly fields: ReadonlyMap<number, ReadonlyMap<number, string>>;
  readonly tables: ReadonlyMap<number, readonly (readonly (TextLabels | undefined)[])[]>;
}

interface Counted {
  readonly text: RichText;
  readonly labels: TextLabels;
}
interface Known {
  readonly texts: WeakMap<RichText, TextLabels>;
  long?: Counted;                          // the long text that was counted last
}
const known = new WeakMap<StyleSheet, Known>();
const LONG = 200;                          // blocks, or rows of a table: what is shorter is as quickly counted

// A text by itself: the body with its tables, a header, a note, a text box. Remembered by the text.
export function labelsOf(document: WordDocument, text: RichText): TextLabels {
  const sheet = styleSheet(document);
  let memory = known.get(sheet);
  if (!memory) known.set(sheet, (memory = { texts: new WeakMap() }));
  const found = memory.texts.get(text);
  if (found) return found;
  const labels = (memory.long && carryOver(document, memory.long, text)) ?? new LabelCounter(document).number(text);
  memory.texts.set(text, labels);
  if (text.blocks.length >= LONG || text.blocks.some((block) => block.type === 'table' && (block as Table).rows.length >= LONG)) memory.long = { text, labels };
  return labels;
}

const NONE: TextLabels = { paragraphs: new Map(), fields: new Map(), tables: new Map() };

// ---- after an edit ----

const MANY = 100;                          // blocks that have changed

// The labels of a text that has changed in one place, if nothing that counts has: most edits only change what
// paragraphs say, or how many there are that are in no list.
function carryOver(document: WordDocument, { text, labels }: Counted, { blocks }: RichText): TextLabels | undefined {
  const old = text.blocks, shorter = Math.min(old.length, blocks.length);
  let from = 0, same = 0; // blocks at the start and at the end
  while (from < shorter && old[from] === blocks[from]) from++;
  while (same < shorter - from && old[old.length - 1 - same] === blocks[blocks.length - 1 - same]) same++;
  const until = old.length - same, moved = blocks.length - old.length;
  if (until - from + until + moved - from > MANY) return undefined;
  const edit = until - from === 1 && !moved && blocks[from]!.type === 'table' ? retyped(blocks[from] as Table) : undefined;
  if (edit && edit.before === old[from]) {
    const counts = ({ rows }: Table): boolean => edit.rows.some((r) => countsIn(document, rows[r]!));
    if (!counts(edit.before) && !counts(blocks[from] as Table)) return labels;
  }
  if (!from && !same) return undefined;    // another text, such as that of one cell of it

  const [before, after] = [counting(document, old, from, until), counting(document, blocks, from, until + moved)];
  if (before.length !== after.length || before.some(({ what }, i) => what !== after[i]!.what)) return undefined;
  if (!moved && before.every(({ index }, i) => index === after[i]!.index)) return labels;
  const places = new Map(before.map(({ index }, i) => [index, after[i]!.index]));
  const move = <T>(all: ReadonlyMap<number, T>): Map<number, T> => new Map([...all].map(([index, label]) => [index < from ? index : index >= until ? index + moved : places.get(index)!, label]));
  return { paragraphs: move(labels.paragraphs), fields: move(labels.fields), tables: move(labels.tables) };
}

// The blocks that have a say in the numbers of others, and what it is.
function counting(document: WordDocument, blocks: readonly Block[], from: number, until: number): { readonly index: number; readonly what: unknown }[] {
  return blocks.slice(from, until).flatMap((block, i): { readonly index: number; readonly what: unknown }[] => {
    if (isParagraph(block) && numberFields(block).length) return [{ index: from + i, what: block }];
    const list = isParagraph(block) ? countedList(document, block) : undefined, section = isParagraph(block) && sectionOf(block.props) !== undefined;
    const what = list || section ? `${list?.id} ${list?.level} ${!!(block as Paragraph).mark?.deleted} ${section}` : block.type === 'table' && hasLists(document, block as Table) ? block : undefined;
    return what === undefined ? [] : [{ index: from + i, what }];
  });
}

const hasLists = (document: WordDocument, table: Table): boolean =>
  table.rows.some((row) => countsIn(document, row));
const countsIn = (document: WordDocument, row: TableRow): boolean =>
  row.cells.some(({ content }) => counting(document, content.blocks, 0, content.blocks.length).length > 0);

// The list a paragraph counts in. None if there is nothing to be seen of it, or if it is only the end of a section: Word saves
// such numbers in RTF as if they were the first, and the next one goes on as if there were none (742508.rtf, 821331.rtf).
const countedList = (document: WordDocument, { props, mark, content }: Paragraph): ReturnType<typeof listOf> => {
  const isUnseen = (mark?.hidden && content.every((inline) => inline.props.hidden)) || (sectionOf(props) && content.every(({ embed }) => embed && isMarker(embed) && embed.type !== 'fieldStart'));
  return isUnseen ? undefined : listOf(document, props);
};

// ---- counting ----

// Goes through a text, paragraph by paragraph. Whoever writes one to a format that counts in another way goes along.
export class LabelCounter {
  readonly #document: WordDocument;
  readonly #sheet: StyleSheet;
  readonly #counters = new Map<ListDefinition, Counters>();
  readonly #started = new Set<string>();   // lists whose own starting numbers have been taken
  readonly #auto = new AutoNumbers();
  #last: Place | undefined;                // that something has counted in

  constructor(document: WordDocument) {
    this.#document = document;
    this.#sheet = styleSheet(document);
  }

  number(text: RichText): TextLabels {
    let paragraphs: Map<number, Label> | undefined, fields: Map<number, ReadonlyMap<number, string>> | undefined, tables: Map<number, (TextLabels | undefined)[][]> | undefined;
    text.blocks.forEach((block, index) => {
      if (isParagraph(block)) {
        const { label, inside } = this.next(block);
        if (label) (paragraphs ??= new Map()).set(index, label);
        if (inside) (fields ??= new Map()).set(index, inside);
      } else if (block.type === 'table') {
        const table = block as Table;
        const cells = table.rows.map((row, r) => row.cells.map((cell, c) => {
          // Only the top cell of a vertical merge counts. An orphan continuation is still visible.
          if (cell.props.merge === 'continue' && !gridCells(table)[r]![c]!.rows) return undefined;
          const labels = this.number(cell.content);
          return labels === NONE ? undefined : labels;
        }));
        if (cells.some((row) => row.some(Boolean))) (tables ??= new Map()).set(index, cells);
      }
    });
    return paragraphs || fields || tables ? { paragraphs: paragraphs ?? NONE.paragraphs, fields: fields ?? NONE.fields, tables: tables ?? NONE.tables } : NONE;
  }

  // The label of the next paragraph, and the numbers within it.
  next(block: Paragraph): { readonly label?: Label | undefined; readonly inside?: ReadonlyMap<number, string> } {
    const list = countedList(this.#document, block), label = list ? this.#next(list, !block.mark?.deleted) : undefined, fields = numberFields(block), inside = fields.length ? this.#fields(block, fields, label && this.#last) : undefined;
    if (sectionOf(block.props)) for (const definition of this.#counters.keys()) if (definition.restartAfterBreak) this.#counters.delete(definition);
    return { label, ...(inside && { inside }) };
  }

  #fields({ props: { style } }: Paragraph, inside: readonly NumberField[], own: Place | undefined): Map<number, string> {
    let before: (Place & { readonly after: boolean }) | undefined;
    return new Map(inside.map((one) => {
      if (one.field.name !== 'LISTNUM') {
        const [, heading] = /^heading ([1-9])$/i.exec(entryOf(this.#document.styles, style ?? '')?.name ?? '') ?? [];
        return [one.index, this.#auto.next(one.field, heading ? Number(heading) : undefined, this.#document.defaults.character.language)];
      }
      const place = placeOf(one, this.#document, own, before, this.#last), start = one.field.switches.get('s');
      before = { ...place, after: one.after };
      return [one.index, this.#next({ id: place.list, level: place.level }, true, start && /^\d+$/.test(start) ? Number(start) : undefined)?.text ?? ''];
    }));
  }

  // The next number of a list at some level, or the one it is told to have.
  #next(list: { readonly id: string; readonly level: number }, counts: boolean, given?: number): Label | undefined {
    const definition = definitionOf(this.#document, list.id), level = this.#sheet.level(list);
    if (!definition || !level) return undefined;
    const known = this.#counters.get(definition), counters: (number | undefined)[] = [...known?.numbers ?? []], labels = (known?.labels ?? []).slice(0, list.level);

    // A list with a start of its own begins anew when it is first met, each level when the list first gets there.
    const start = `${list.id} ${list.level}`, own = ownStart(this.#document, list.id, list.level);
    if (own !== undefined && !this.#started.has(start)) counters[list.level] = undefined;
    this.#started.add(start);

    const now = counters[list.level];
    counters[list.level] = given ?? (now === undefined ? own ?? level.start ?? 0 : now + 1);
    // Levels above that have not been met count as begun.
    for (let above = 0; above < list.level; above++) counters[above] ??= this.#sheet.level({ id: list.id, level: above })?.start ?? 0;
    // Levels below start again, unless they are told to go on.
    for (let below = list.level + 1; below < 9; below++) {
      const restart = this.#sheet.level({ id: list.id, level: below })?.restart;
      if (restart === undefined || (restart > 0 && list.level < restart)) counters[below] = undefined;
    }
    const numbers = counters.slice(0, list.level + 1).map((value) => value ?? 0);
    const under = labels.findLast(Boolean), parts = { list: list.id, level, numbers, ...(under && { under }), ...(level.picture !== undefined && { picture: level.picture }) };
    const label: Label = { text: writeLabel(this.#document, parts), ...parts };
    // One whose mark has been deleted is a part of the next, and does not count.
    if (counts) {
      this.#last = { list: list.id, level: list.level };
      labels[list.level] = label;
      this.#counters.set(definition, { numbers: counters, labels });
    }
    return label;
  }
}

interface Counters {
  readonly numbers: readonly (number | undefined)[]; // that each level is at, or undefined before its next start
  readonly labels: readonly (Label | undefined)[];   // the last of each level that is not over
}

// The text of a label, or of a part of its pattern. In legal numbering Roman numerals and letters become digits, but 01
// stays as it is.
export function writeLabel(document: WordDocument, { list, level, numbers }: Pick<Label, 'list' | 'level' | 'numbers'>, pattern = level.text, reference = false): string {
  const writer = document.settings.textRules === 'writer';
  if (level.format === 'bullet' && !reference) return writer ? pattern : pattern.replace(/%[1-9]/g, '');
  // One place that is not to be had spoils it all ([MS-OI29500] 2.1.283).
  if ([...pattern.matchAll(/%([1-9])/g)].some(([, number]) => Number(number) > numbers.length)) return '';
  const language = level.character?.language ?? document.defaults.character.language, show = writer ? formatNumber : listNumber;
  return pattern.replace(/%([1-9])/g, (_, number: string) => {
    const index = Number(number) - 1, from = styleSheet(document).level({ id: list, level: index });
    if (!from || from.format === 'none' || (reference && from.format === 'bullet')) return '';
    const format = level.legal && from.format !== 'decimalZero' ? 'decimal' : from.format;
    const value = numbers[index]!;
    const text = show(value, format, { ...(from.customFormat !== undefined && { custom: from.customFormat }), ...(language !== undefined && { language }) });
    return reference && !text && value === 0 ? ' ' : text;
  });
}
