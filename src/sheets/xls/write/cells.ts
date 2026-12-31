// The cells of a sheet with its rows and columns, as records. Rows go in blocks of 32: first what is said of the rows
// themselves, then their cells. An index in front leads to each block.
import { isRichText } from '../../../core/text/text.ts';
import { CALCULATE_ARRAY, CALCULATE_CELL, cellMark } from '../../cell-mark.ts';
import { resolveFormat } from '../../format.ts';
import { type CellRange, type Grid, MAX_COLUMNS } from '../../grid.ts';
import type { Cell, CellFont, CellFormat, CellValue, ColumnInfo, DataTable, RowInfo, Sheet, Workbook } from '../../model.ts';
import { parseCell, parseRange } from '../../refs.ts';
import { wholeArrays } from '../../whole-arrays.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import { phoneticsOf } from '../../biff/phonetics.ts';
import type { Tokens } from '../../biff/formula/write.ts';
import { errorCode, toRk } from '../../../core/ole/biff/values.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import type { RichString } from '../text.ts';
import type { LinkTable } from './links.ts';
import { usualHeight } from '../../widths.ts';
import type { Losses } from './losses.ts';
import { LAST_COLUMN, LAST_ROW } from './ranges.ts';
import { richString, writeFormulaString, type StringTable } from './strings.ts';
import type { StyleTable } from './styles.ts';

const ROOM: CellRange = { top: 0, left: 0, bottom: LAST_ROW, right: LAST_COLUMN };
const BLOCK = 32, CELL_DEFAULT = 15, THICK_TOP = 0x10000000, THICK_BOTTOM = 0x20000000;
const CALCULATE = 1;                       // for a formula whose result is not known
const PART_OF_ARRAY = 0x01, PART_OF_TABLE = 0x02;
const NO_FORMULA: Tokens = { tokens: new Uint8Array(0), extra: new Uint8Array(0) };

export interface CellTarget {
  readonly records: RecordWriter;
  readonly styles: StyleTable;
  readonly strings: StringTable;
  readonly links: LinkTable;
  readonly losses: Losses;
  readonly workbook: Pick<Workbook, 'styles'>;
}

type Entry = readonly [column: number, cell: Cell];

const withPhonetics = (string: RichString, extra: string, idOf: (font: CellFont) => number): RichString => {
  const phonetics = phoneticsOf(extra);
  return phonetics ? { ...string, phonetics: { ...phonetics, fontId: phonetics.font ? idOf(phonetics.font) : 0 } } : string;
};

export class CellWriter {
  readonly #target: CellTarget;
  readonly #grid: Grid;
  readonly #sheet: number;
  readonly #rows = new Map<number, RowInfo>();
  // Arrays and tables that reach the row that is being written, or one after it.
  #filled: { readonly range: CellRange; readonly at: number; readonly token: number }[] = [];
  readonly used: CellRange | undefined;
  readonly usualRow: number;               // how high a row is that says nothing, in twentieths of a point

  constructor(target: CellTarget, { grid, defaults }: Pick<Sheet, 'grid' | 'defaults'>, index: number) {
    this.#target = target;
    this.usualRow = Math.round((defaults?.rowHeight ?? usualHeight(target.styles.normal)) * 20);
    this.#grid = wholeArrays(grid, { bottom: LAST_ROW, right: LAST_COLUMN, onDropped: () => target.losses.add('formulas') });
    this.#sheet = index;
    for (const [at, count, info] of grid.rows()) {
      for (let row = at; row < Math.min(at + count, LAST_ROW + 1); row++) this.#rows.set(row, info);
    }
    this.used = this.#usedRange();
  }

  // The cells that there is room for.
  #usedRange(): CellRange | undefined {
    const used = this.#grid.used;
    return used && used.top <= LAST_ROW && used.left <= LAST_COLUMN
      ? { ...used, bottom: Math.min(used.bottom, LAST_ROW), right: Math.min(used.right, LAST_COLUMN) } : undefined;
  }

  // The deepest levels of the outline, of rows and of columns.
  get levels(): readonly [rows: number, columns: number] {
    const deepest = (infos: Iterable<readonly [number, number, RowInfo | ColumnInfo]>): number => {
      let most = 0;
      for (const [, , { level = 0 }] of infos) most = Math.max(most, level);
      return Math.min(most, 7);
    };
    return [deepest(this.#grid.rows()), deepest(this.#grid.columns())];
  }

  // `usual`: the width of columns that say none, which the file has to.
  writeColumns(usual = DEFAULT_WIDTH): void {
    const { records, styles } = this.#target;
    for (const [at, count, info] of this.#grid.columns()) {
      const toEnd = at + count === MAX_COLUMNS;
      if (at > LAST_COLUMN && !toEnd) continue;
      const { width, custom, bestFit, hidden, level = 0, collapsed, format } = info;
      records.record(RECORD.ColInfo, (out) => {
        out.u16(Math.min(at, 256)).u16(toEnd ? 256 : Math.min(at + count - 1, LAST_COLUMN)).u16(Math.min(Math.round((width ?? usual) * 256), 0xff00))
          .u16(format ? styles.xf(format) : CELL_DEFAULT);
        out.u16((hidden ? 1 : 0) | (custom ? 2 : 0) | (bestFit ? 4 : 0) | (Math.min(level, 7) << 8) | (collapsed ? 0x1000 : 0))
          .u16(0);
      });
    }
  }

  // The rows with their cells. Gives where the DBCell records are, for the index.
  writeRows(): number[] {
    const blocks: number[] = [], pending = this.#blocks();
    for (const { rows, cells } of pending) blocks.push(this.#writeBlock(rows, cells));
    return blocks;
  }

  // Blocks of 32 rows in which something is.
  *#blocks(): Generator<{ readonly rows: readonly number[]; readonly cells: ReadonlyMap<number, readonly Entry[]> }> {
    const described = [...this.#rows.keys()].sort((a, b) => a - b), cells = this.#grid.cells(ROOM)[Symbol.iterator]();
    let next = cells.next(), at = 0;
    while (!next.done || at < described.length) {
      const first = Math.min(next.done ? Infinity : next.value[0], described[at] ?? Infinity), block = Math.floor(first / BLOCK);
      const rows = new Set<number>(), found = new Map<number, Entry[]>();
      for (; at < described.length && Math.floor(described[at]! / BLOCK) === block; at++) rows.add(described[at]!);
      for (; !next.done && Math.floor(next.value[0] / BLOCK) === block; next = cells.next()) {
        const [row, column, cell] = next.value;
        rows.add(row);
        const line = found.get(row);
        if (line) line.push([column, cell]);
        else found.set(row, [[column, cell]]);
      }
      yield { rows: [...rows].sort((a, b) => a - b), cells: found };
    }
  }

  #writeBlock(rows: readonly number[], cells: ReadonlyMap<number, readonly Entry[]>): number {
    const { records } = this.#target, { out } = records, start = out.length, offsets: number[] = [];
    for (const row of rows) this.#writeRow(row, cells.get(row));
    let from = start + ROW_SIZE;
    for (const row of rows) {
      const line = cells.get(row), at = out.length;
      if (!line) continue;
      if (this.#filled.length) this.#filled = this.#filled.filter(({ range }) => range.bottom >= row);
      this.#writeCells(row, line);
      offsets.push(at - from);
      from = at;
    }
    const at = out.length;
    records.record(RECORD.DBCell, (out) => {
      out.u32(at - start);
      for (const offset of offsets) out.u16(Math.min(offset, 0xffff));
    });
    return at;
  }

  #writeRow(row: number, cells: readonly Entry[] | undefined): void {
    const { height, custom, hidden, level = 0, collapsed, thickTop, thickBottom, format } = this.#rows.get(row) ?? {};
    const { records, styles } = this.#target;
    records.record(RECORD.Row, (out) => {
      out.u16(row).u16(cells?.[0]?.[0] ?? 0).u16(cells ? cells.at(-1)![0] + 1 : 0);
      // LibreOffice goes by the height also where a bit says that nobody has set it.
      out.u16(height === undefined ? 0x8000 | this.usualRow : Math.min(Math.round(height * 20), 8192)).u32(0);
      out.u32((Math.min(level, 7) | (collapsed ? 0x10 : 0) | (hidden ? 0x20 : 0) | (custom ? 0x40 : 0) | (format ? 0x80 : 0)
        | 0x100 | ((format ? styles.xf(format) : CELL_DEFAULT) << 16) | (thickTop ? THICK_TOP : 0) | (thickBottom ? THICK_BOTTOM : 0)) >>> 0);
    });
  }

  // Numbers and empty cells beside one another go together in one record.
  #writeCells(row: number, line: readonly Entry[]): void {
    const { styles, records } = this.#target;
    for (let i = 0; i < line.length; ) {
      const [column, cell] = line[i]!, kind = this.#filled.length ? undefined : groupOf(cell);
      let end = i + 1;
      while (kind && end < line.length && line[end]![0] === column + end - i && groupOf(line[end]![1]) === kind) end++;
      const group = line.slice(i, end);
      i = end;
      if (group.length === 1 || !kind) this.#writeCell(row, column, cell);
      else records.record(kind === 'blank' ? RECORD.MulBlank : RECORD.MulRk, (out) => {
        out.u16(row).u16(column);
        for (const [, { format, value }] of group) {
          out.u16(styles.xf(format));
          if (kind === 'rk') out.u32(toRk(value as number)! >>> 0);
        }
        out.u16(column + group.length - 1);
      });
    }
  }

  #writeCell(row: number, column: number, cell: Cell): void {
    const { styles, records } = this.#target, { value } = cell, xf = styles.xf(cell.format);
    const isIn = this.#filled.find(({ range }) =>
      row >= range.top && row <= range.bottom && column >= range.left && column <= range.right);
    if (cell.formula !== undefined || cell.table || isIn) {
      if (this.#writeFormula(row, column, cell, xf, isIn)) return;
    }
    const start = (out: Writer): Writer => out.u16(row).u16(column).u16(xf);
    if (value === undefined) return records.record(RECORD.Blank, start);
    if (typeof value === 'number') {
      const rk = toRk(value);
      return records.record(rk === undefined ? RECORD.Number : RECORD.RK,
        (out) => (rk === undefined ? start(out).f64(finite(value)) : start(out).u32(rk >>> 0)));
    }
    if (typeof value === 'string' || isRichText(value)) {
      const string = this.#target.strings.number(cell.extra ? withPhonetics(this.#string(value, cell.format), cell.extra, (font) => this.#target.styles.font(font))
        : this.#string(value, cell.format));
      return records.record(RECORD.LabelSst, (out) => start(out).u32(string));
    }
    records.record(RECORD.BoolErr,
      (out) => (typeof value === 'boolean' ? start(out).u8(value ? 1 : 0).u8(0) : start(out).u8(errorCode(value.error)).u8(1)));
  }

  #string(value: Extract<CellValue, string | object>, format: CellFormat | undefined): ReturnType<typeof richString> {
    const { styles, workbook } = this.#target;
    return richString(value as Parameters<typeof richString>[0],
      isRichText(value) ? resolveFormat(workbook, format).font ?? {} : {}, (font) => styles.font(font), { losses: this.#target.losses });
  }

  // ---- formulas ----

  // False if this format cannot say the formula: then only its result is written.
  #writeFormula(
    row: number, column: number, { formula, array, table, dynamic, value, extra }: Cell, xf: number,
    isIn: { readonly at: number; readonly token: number } | undefined,
  ): boolean {
    const { links, losses, records } = this.#target, here = { row, column };
    const range = table ? parseRange(table.range) : array !== undefined || dynamic
      ? clipped(parseRange(array ?? '') ?? { top: row, bottom: row, left: column, right: column }) : undefined;
    const isArray = range !== undefined && !table;
    const tokens = formula === undefined ? NO_FORMULA
      : links.formula(formula, this.#sheet, { as: isArray ? 'A' : 'V', array: isArray, here });
    if (!tokens) losses.add('formulas');
    if (!tokens || (range && !table && formula === undefined)) return false;
    let first = isIn?.at ?? 0, token = isIn?.token ?? 0;
    if (range) {
      first = row * 0x10000 + column;
      token = table ? PART_OF_TABLE : PART_OF_ARRAY;
      if (range.top !== range.bottom || range.left !== range.right) this.#filled.push({ range, at: first, token });
    }
    const isPart = range !== undefined || isIn !== undefined, mark = cellMark(extra);
    const calculate = value === undefined || mark.includes(CALCULATE_CELL);
    const text = typeof value === 'string' || isRichText(value) ? richString(value, {}, () => 0, { losses }).text : undefined;
    // With fAlwaysCalc, an inline blank is indistinguishable from a missing result.
    // An explicit String record keeps the cached empty text and the calculation flag.
    const string = text !== undefined && (text !== '' || calculate);
    records.record(RECORD.Formula, (out) => {
      writeResult(out.u16(row).u16(column).u16(xf), value, string);
      out.u16(calculate ? CALCULATE : 0).u32(0);
      if (isPart) out.u16(5).u8(token).u16(Math.floor(first / 0x10000)).u16(first % 0x10000);
      else out.u16(tokens.tokens.length).bytes(tokens.tokens).bytes(tokens.extra);
    });
    if (range && table) records.record(RECORD.Table, (out) => writeTable(out, range, table));
    else if (range) {
      records.record(RECORD.Array, (out) => writeEdges(out, range).u16(mark.includes(CALCULATE_ARRAY) ? CALCULATE : 0)
        .u32(0).u16(tokens.tokens.length).bytes(tokens.tokens).bytes(tokens.extra));
    }
    if (string) writeFormulaString(records, text);
    return true;
  }
}

const DEFAULT_WIDTH = 9.140625;
const ROW_SIZE = 20;                       // of a Row record, with its header

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
const clipped = (range: CellRange): CellRange => ({
  ...range, bottom: Math.min(range.bottom, LAST_ROW), right: Math.min(range.right, LAST_COLUMN),
});

// Which cells can share a record with their neighbors.
const groupOf = ({ value, formula, table }: Cell): 'blank' | 'rk' | undefined =>
  (formula !== undefined || table ? undefined : value === undefined ? 'blank'
    : typeof value === 'number' && toRk(value) !== undefined ? 'rk' : undefined);

// A number as it is; of other results the kind, and the value if it is small. A text comes in a record behind.
function writeResult(out: Writer, value: CellValue | undefined, string: boolean): void {
  if (typeof value === 'number') return void out.f64(finite(value));
  const [kind, content] = string ? [0, 0]
    : typeof value === 'boolean' ? [1, value ? 1 : 0]
    : typeof value === 'object' && 'error' in value ? [2, errorCode(value.error)] : [3, 0];
  out.u8(kind).u8(0).u8(content).u8(0).u16(0).u16(0xffff);
}

const writeEdges = (out: Writer, { top, bottom, left, right }: CellRange): Writer => out.u16(top).u16(bottom).u8(left).u8(right);

function writeTable(out: Writer, range: CellRange, { rowInput, columnInput }: DataTable): void {
  const isBoth = rowInput !== undefined && columnInput !== undefined;
  const places = [rowInput ?? columnInput, isBoth ? columnInput : undefined].map((name) =>
    (name === undefined ? undefined : parseCell(name)));
  const lost = (i: number, bit: number): number => ((i === 0 || isBoth) && !places[i] ? bit : 0);
  writeEdges(out, clipped(range)).u16((isBoth ? 8 : rowInput !== undefined ? 4 : 0) | lost(0, 0x10) | lost(1, 0x20));
  for (const place of places) out.u16(place?.row ?? 0).u16(place?.column ?? 0);
}
