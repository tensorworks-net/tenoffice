// The rows of a sheet as XML. A row is laid out in stretches of columns: what is said there of cells that are not there
// (their look, what may be typed, whether they are covered), which many rows share, and the cells over that. Rows and
// cells that are the same are said once. It is text from the start, for there may be a million rows.
import type { XmlNode } from '../../core/package/xml.ts';
import { serialize, type XmlElement } from '../../core/package/xml.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { Cell, ColumnInfo, RowInfo, Sheet } from '../model.ts';
import type { ConditionMap } from './conditions.ts';
import type { CellWriter } from './write-cells.ts';

export interface HeldThings { readonly before: readonly XmlElement[]; readonly after: readonly XmlElement[] } // the note of a cell, and its drawings

export interface RowsInput {
  readonly sheet: Sheet;
  readonly cells: CellWriter;
  readonly merges: readonly CellRange[];
  readonly validations: readonly { readonly name: string; readonly range: CellRange }[];
  readonly conditions?: readonly ConditionMap[];
  readonly held: ReadonlyMap<number, ReadonlyMap<number, HeldThings>>; // by row and column
  readonly rowStyle: (info: RowInfo, breaks: boolean) => string;
  readonly filtered?: CellRange | undefined; // rows that a filter hides
}

type Maps = readonly XmlElement[];
// Stretches of columns, each to the last one before the next begins.
interface Stretch { readonly from: number; readonly to: number; readonly style?: string; readonly isColumns?: boolean; readonly maps?: Maps; readonly validation?: string; readonly covered?: boolean; readonly merge?: CellRange }

export interface WrittenRow { readonly at: number; readonly count: number; readonly info: RowInfo; readonly node: XmlNode }

const NO_INFO: RowInfo = {};
const PREFIXES = ['table', 'office', 'calcext', 'text', 'xlink']; // of rows that hold nothing but cells

// `titles`: rows that are printed on every page, and so stand by themselves.
export function* writeRows(input: RowsInput, titles?: readonly [first: number, last: number]): Generator<WrittenRow> {
  const { sheet, cells, held, conditions: mapped = [] } = input, { grid } = sheet, breaks = new Set(sheet.page?.rowBreaks), infos = grid.rowInfos;
  const steps = [...new Set([
    0, MAX_ROWS, ...infos.flatMap(({ at, count }) => [at, at + count]), ...input.merges.flatMap(({ top, bottom }) => [top, top + 1, bottom + 1]), ...[...input.validations, ...mapped].flatMap(({ range }) => [range.top, range.bottom + 1]),
    ...[...held.keys()].flatMap((row) => [row, row + 1]), ...[...breaks].flatMap((row) => [row, row + 1]), ...(titles ? [titles[0], titles[1] + 1] : []), ...(input.filtered ? [input.filtered.top + 1, input.filtered.bottom + 1] : []),
  ])].filter((row) => row >= 0 && row <= MAX_ROWS).sort((a, b) => a - b);
  const merges = inOrder(input.merges, (range) => range), validations = inOrder(input.validations, ({ range }) => range), conditions = inOrder(mapped, ({ range }) => range), columns = grid.columnInfos;
  const rows = cellsByRow(grid.cells());
  // Those of the conditions that a cell has, the first ones first: one list for all cells that have the same
  const lists = new Map<string, Maps>(), mapsOf = (those: readonly ConditionMap[]): Maps | undefined => {
    if (!those.length) return undefined;
    const byOrder = new Map([...those].sort((a, b) => a.order - b.order).map(({ order, map }) => [order, map])), key = [...byOrder.keys()].join();
    let list = lists.get(key);
    if (!list) lists.set(key, (list = [...byOrder.values()]));
    return list;
  };
  let next = rows.next(), nextInfo = 0;

  for (let s = 0; s + 1 < steps.length; s++) {
    const from = steps[s]!, to = steps[s + 1]!;
    while (nextInfo < infos.length && infos[nextInfo]!.at + infos[nextInfo]!.count <= from) nextInfo++;
    const found = infos[nextInfo], info = found && found.at <= from ? found.info : NO_INFO;
    const own = { merges: merges(from), validations: validations(from) }, stretches = layOut(columns, info, own.merges, own.validations, from, cells, conditions(from), mapsOf), things = held.get(from);
    const isFiltered = info.hidden === true && input.filtered !== undefined && from > input.filtered.top && from <= input.filtered.bottom;
    const open = `<table:table-row table:style-name="${input.rowStyle(info, breaks.has(from))}"${info.hidden ? ` table:visibility="${isFiltered ? 'filter' : 'collapse'}"` : ''}`;
    // Rows that are alike wait here for the next one
    let waiting: { readonly at: number; count: number; readonly content: string } | undefined;
    const flush = function* (): Generator<WrittenRow> {
      if (waiting) yield { at: waiting.at, count: waiting.count, info, node: { raw: `${open}${waiting.count > 1 ? ` table:number-rows-repeated="${waiting.count}"` : ''}>${waiting.content}</table:table-row>`, ...(!things && { prefixes: PREFIXES }) } };
      waiting = undefined;
    };
    const add = function* (at: number, count: number, content: string, isAlone = false): Generator<WrittenRow> {
      // Calc drops formulas after the first row of a repeated block, even
      // with caches. Check only rows that would repeat. Typed errors are
      // also formulas in the file.
      if (waiting && waiting.content === content && !isAlone && !content.includes(' table:formula=')) { waiting.count += count; return; }
      yield* flush();
      waiting = { at, count, content };
      if (isAlone) yield* flush();
    };
    let row = from, blank: string | undefined;
    while (!next.done && next.value.row < to) {
      const { row: at, list } = next.value;
      if (at > row) yield* add(row, at - row, (blank ??= writeCells(row, stretches, [], undefined, cells)));
      yield* add(at, 1, writeCells(at, stretches, list, things, cells), things !== undefined || list.some(([, cell]) => cell.array !== undefined || cell.table !== undefined));
      row = at + 1;
      next = rows.next();
    }
    if (row < to) yield* add(row, to - row, (blank ??= writeCells(row, stretches, [], things, cells)), things !== undefined);
    yield* flush();
  }
}

function* cellsByRow(cells: Iterable<readonly [row: number, column: number, cell: Cell]>): Generator<{ readonly row: number; readonly list: readonly (readonly [column: number, cell: Cell])[] }> {
  let row = -1, list: (readonly [number, Cell])[] = [];
  for (const [at, column, cell] of cells) {
    if (at !== row) {
      if (list.length) yield { row, list };
      [row, list] = [at, []];
    }
    list.push([column, cell]);
  }
  if (list.length) yield { row, list };
}

// Those of the things that a row is in, for rows that are asked for from top to bottom.
function inOrder<T>(things: readonly T[], rangeOf: (thing: T) => CellRange): (row: number) => readonly T[] {
  const waiting = [...things].sort((a, b) => rangeOf(a).top - rangeOf(b).top);
  let next = 0, open: T[] = [];
  return (row) => {
    if (open.some((thing) => rangeOf(thing).bottom < row)) open = open.filter((thing) => rangeOf(thing).bottom >= row);
    if (next < waiting.length && rangeOf(waiting[next]!).top <= row) {
      open = [...open];
      while (next < waiting.length && rangeOf(waiting[next]!).top <= row) { const thing = waiting[next++]!; if (rangeOf(thing).bottom >= row) open.push(thing); }
    }
    return open;
  };
}

function layOut(columns: readonly { readonly at: number; readonly count: number; readonly info: ColumnInfo }[], { format }: RowInfo, merges: readonly CellRange[], validations: RowsInput['validations'], row: number, cells: CellWriter,
  conditions: readonly ConditionMap[], mapsOf: (those: readonly ConditionMap[]) => Maps | undefined): Stretch[] {
  const looks = format ? [{ at: 0, count: MAX_COLUMNS, info: { format } }] : columns.filter(({ info }) => info.format);
  if (!looks.length && !merges.length && !validations.length && !conditions.length) return [];
  const steps = [...new Set([
    0, ...looks.flatMap(({ at, count }) => [at, at + count]), ...merges.flatMap(({ left, right }) => [left, left + 1, right + 1]), ...[...validations, ...conditions].flatMap(({ range }) => [range.left, range.right + 1]),
  ])].sort((a, b) => a - b);
  const byLeft = [...merges].sort((a, b) => a.left - b.left), validated = [...validations].sort((a, b) => a.range.left - b.range.left), result: Stretch[] = [];
  let l = 0, m = 0;
  for (let i = 0; i + 1 < steps.length; i++) {
    const from = steps[i]!, to = Math.min(steps[i + 1]!, MAX_COLUMNS) - 1;
    if (from > to) break;
    while (l < looks.length && looks[l]!.at + looks[l]!.count <= from) l++;
    while (m < byLeft.length && byLeft[m]!.right < from) m++;
    const look = looks[l], merge = byLeft[m], isIn = merge !== undefined && merge.left <= from, isFirst = isIn && merge.left === from && merge.top === row;
    const validation = validated.find(({ range }) => range.left <= from && range.right >= from)?.name, maps = mapsOf(conditions.filter(({ range }) => range.left <= from && range.right >= from));
    const isLook = look !== undefined && look.at <= from;
    result.push({
      from, to, ...((isLook || maps) && { style: cells.style(isLook ? look.info.format : undefined, true, undefined, maps), ...(!format && !maps && { isColumns: true }) }), ...(maps && { maps }),
      ...(validation && { validation }), ...(isIn && (isFirst ? { merge } : { covered: true })),
    });
  }
  return result;
}

function writeCells(row: number, stretches: readonly Stretch[], list: readonly (readonly [column: number, cell: Cell])[], things: ReadonlyMap<number, HeldThings> | undefined, cells: CellWriter): string {
  const out: string[] = []; // joined at the end, for a text that was added to keeps all of its parts
  let open = '', rest = '', count = 0, column = 0;
  const flush = (): void => {
    if (count > 1) out.push(open, ` table:number-columns-repeated="${count}"`, rest); else if (count) out.push(open, rest);
    count = 0;
  };
  const add = (many: number, tag: string, tail: string, isAlone: boolean): void => {
    // Calc imports a repeated formula as one column, shifting the cells that
    // follow it to the left. This happens with or without a cached result.
    if (count && !isAlone && tag === open && tail === rest && !tag.includes(' table:formula=')) { count += many; return; }
    flush();
    [open, rest, count] = [tag, tail, many];
    if (isAlone) flush();
  };
  const put = (to: number, stretch: Stretch | undefined, cell: Cell | undefined, held: HeldThings | undefined): void => {
    const name = stretch?.covered ? 'table:covered-table-cell' : 'table:table-cell', { style, validation, merge } = stretch ?? {};
    const own = cell ? cells.cell(cell, row, column) : undefined, look = cell ? cells.styleOf(cell, row, column, style !== undefined, stretch?.maps) : stretch?.isColumns ? undefined : style;
    const tag = `<${name}${look === undefined ? '' : ` table:style-name="${look}"`}${validation === undefined ? '' : ` table:content-validation-name="${validation}"`}${merge ? spans(merge) : ''}${own?.attributes ?? ''}`;
    const content = `${held?.before.map(serialize).join('') ?? ''}${own?.content ?? ''}${held?.after.map(serialize).join('') ?? ''}`;
    // ODF forbids repeating a merged cell. Each adjacent vertical span needs its own anchor.
    add(to - column + 1, tag, content ? `>${content}</${name}>` : '/>', merge !== undefined || held !== undefined || cell?.array !== undefined);
    column = to + 1;
  };
  const special = things ? [...new Set([...list.map(([at]) => at), ...things.keys()])].sort((a, b) => a - b) : undefined;
  let s = 0, c = 0;
  const upTo = (end: number): void => { // cells that are not there, up to a column
    while (column < end) {
      while (s < stretches.length && stretches[s]!.to < column) s++;
      const stretch = stretches[s];
      put(Math.min(end, stretch ? (stretch.from > column ? stretch.from : stretch.to + 1) : end) - 1, stretch && stretch.from <= column ? stretch : undefined, undefined, undefined);
    }
  };
  for (let i = 0, end = special?.length ?? list.length; i < end; i++) {
    const at = special ? special[i]! : list[i]![0];
    upTo(at);
    while (s < stretches.length && stretches[s]!.to < at) s++;
    const stretch = stretches[s], cell = list[c]?.[0] === at ? list[c++]![1] : undefined;
    put(at, stretch && stretch.from <= at ? stretch : undefined, cell, things?.get(at));
  }
  upTo(stretches.at(-1) ? stretches.at(-1)!.to + 1 : 0);
  flush();
  return out.length ? out.join('') : '<table:table-cell/>';
}

const spans = ({ top, left, bottom, right }: CellRange): string => ` table:number-columns-spanned="${right - left + 1}" table:number-rows-spanned="${bottom - top + 1}"`;
