// The cells of a sheet with its rows, as records.
import { isRichText, plainText } from '../../../core/text/text.ts';
import { CALCULATE_ARRAY, CALCULATE_CELL, cellMark } from '../../cell-mark.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../../grid.ts';
import type { Cell, CellValue, DataTable, RowInfo } from '../../model.ts';
import { parseCell, parseRange } from '../../refs.ts';
import { wholeArrays } from '../../whole-arrays.ts';
import { marksOf, type CellSource } from '../../xlsx/cells.ts';
import { LONGEST_TEXT, visibleText } from '../../text-limit.ts';
import { writeReadable } from '../../xlsx/formula.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import { errorCode, toRk } from '../../../core/ole/biff/values.ts';
import type { Tokens } from '../../biff/formula/write.ts';
import { ALWAYS_CALCULATE } from '../read/cells.ts';
import { NO_TOKENS, writeRange, writeText } from '../fields.ts';
import { RECORD, type RecordWriter } from '../records.ts';
import type { LinkWriter } from './links.ts';

const PART_OF_ARRAY = 0x01;
const SEGMENT = 1024;                      // columns
const PHONETIC = 0x1000000;
const NO_CELLS: readonly Entry[] = [], USUAL: RowInfo = {};

type Entry = readonly [column: number, cell: Cell];

export interface CellTarget {
  readonly records: RecordWriter;
  readonly links: LinkWriter;
  readonly sheet: number;                  // the place of the sheet in the workbook
  readonly height: number;                 // of rows that say nothing of it, in points
  readonly failed: (formulas: number) => void; // those that could not be written
}

export function writeCells(target: CellTarget, source: CellSource): void {
  new CellWriter(target, source).write();
}

class CellWriter {
  readonly #target: CellTarget;
  readonly #source: CellSource;
  // Arrays and data tables that reach the row that is being written, or one after it.
  #filled: { readonly range: CellRange; readonly row: number; readonly column: number }[] = [];
  #failed = 0;

  constructor(target: CellTarget, source: CellSource) {
    this.#target = target;
    this.#source = source;
  }

  write(): void {
    const grid = wholeArrays(this.#source.grid, { bottom: MAX_ROWS - 1, right: MAX_COLUMNS - 1, onDropped: () => void this.#failed++ }), stretches = grid.rows();
    let stretch = stretches.next(), next = 0;                  // rows before it have been written
    // Rows up to one that has cells, which may say something of themselves too.
    const writeRow = (row: number, cells: readonly Entry[]): void => {
      while (!stretch.done && stretch.value[0] <= row) {
        const [at, count, info] = stretch.value, end = Math.min(at + count, row);
        for (let i = Math.max(at, next); i < end; i++) this.#row(i, info, NO_CELLS);
        next = Math.max(next, end);
        if (at + count > row) break;
        stretch = stretches.next();
      }
      if (row === Infinity) return;
      this.#row(row, !stretch.done && stretch.value[0] <= row ? stretch.value[2] : USUAL, cells);
      next = row + 1;
    };
    let row = -1, line: Entry[] = [];
    for (const [at, column, cell] of grid.cells()) {
      if (at !== row) {
        if (row >= 0) writeRow(row, line);
        row = at;
        line = [];
      }
      line.push([column, cell]);
    }
    if (row >= 0) writeRow(row, line);
    writeRow(Infinity, NO_CELLS);
    if (this.#failed) this.#target.failed(this.#failed);
  }

  #row(row: number, { height, custom, hidden, level = 0, collapsed, thickTop, thickBottom, format }: RowInfo, cells: readonly Entry[]): void {
    const { records, height: usual } = this.#target, spans: [first: number, last: number][] = [];
    for (const [column] of cells) {
      const span = spans.at(-1);
      if (span && Math.floor(span[0] / SEGMENT) === Math.floor(column / SEGMENT)) span[1] = column;
      else spans.push([column, column]);
    }
    records.record(RECORD.RowHdr, (out) => {
      out.u32(row).u32(format ? this.#source.formatIndex(format) : 0).u16(Math.min(Math.round((height ?? usual) * 20), 0x2000))
        .u8((thickTop ? 1 : 0) | (thickBottom ? 2 : 0));
      out.u8(Math.min(level, 7) | (collapsed ? 8 : 0) | (hidden ? 0x10 : 0) | (custom ? 0x20 : 0) | (format ? 0x40 : 0)).u8(0)
        .u32(spans.length);
      for (const [first, last] of spans) out.u32(first).u32(last);
    });
    if (this.#filled.length) this.#filled = this.#filled.filter(({ range }) => range.bottom >= row);
    for (const [column, cell] of cells) this.#cell(row, column, cell);
  }

  #cell(row: number, column: number, cell: Cell): void {
    const { records } = this.#target, source = this.#source;
    const { formula, table, extra, phonetic, format } = cell;
    const mark = cellMark(extra);
    const xf = source.formatIndex(format) + (phonetic ? PHONETIC : 0);
    const start = (out: Writer): Writer => out.u32(column).u32(xf), value = this.#fitting(cell.value);
    const what = table && parseRange(table.range);
    if (what) records.record(RECORD.Table, (out) => writeTable(out, what, table));
    const { cm, vm } = marksOf(cell, source, true);
    if (cm !== undefined) records.record(RECORD.CellMeta, (out) => out.u32(cm));
    if (vm !== undefined) records.record(RECORD.ValueMeta, (out) => out.u32(vm));
    const isIn = this.#filled.length
      ? this.#filled.find(({ range }) => row >= range.top && row <= range.bottom && column >= range.left && column <= range.right)
      : undefined;
    if ((formula !== undefined || isIn) && this.#formula(row, column, cell, value, start, isIn)) return;
    if (value === undefined) records.record(RECORD.CellBlank, start);
    else if (typeof value === 'number') {
      const rk = toRk(value);
      if (rk === undefined) records.record(RECORD.CellReal, (out) => start(out).f64(value));
      else records.record(RECORD.CellRk, (out) => start(out).u32(rk >>> 0));
    } else if (typeof value === 'boolean') records.record(RECORD.CellBool, (out) => start(out).u8(value ? 1 : 0));
    else if (typeof value === 'string' || isRichText(value)) {
      const index = source.stringIndex(value, extra?.slice(mark.length) || undefined, format);
      records.record(RECORD.CellIsst, (out) => start(out).u32(index));
    } else records.record(RECORD.CellError, (out) => start(out).u8(errorCode(value.error)));
  }

  // What Excel can have in a cell.
  #fitting(value: CellValue | undefined): CellValue | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : { error: '#NUM!' };
    const text = typeof value === 'string' ? value : isRichText(value) ? plainText(value) : '';
    if (text.length <= LONGEST_TEXT) return value;
    this.#source.onLongText(text.length);
    return visibleText(text);
  }

  // False if the formula cannot be said: then only its result is written.
  #formula(
    row: number, column: number, { formula, array, extra }: Cell, value: CellValue | undefined, start: (out: Writer) => Writer,
    isIn: { readonly row: number; readonly column: number } | undefined,
  ): boolean {
    const { links, records, sheet } = this.#target, here = { row, column };
    const range = array === undefined ? undefined : parseRange(array) ?? { top: row, bottom: row, left: column, right: column };
    const isArray = range !== undefined;
    const tokens = formula === undefined ? NO_TOKENS
      : links.formula(writeReadable(formula, { ...this.#source, binary: true, table: this.#source.tableAt(row, column) }), sheet, {
        as: isArray ? 'A' : 'V', array: isArray, here,
      });
    if (!tokens) this.#failed++;
    if (!tokens || (isArray && formula === undefined)) return false;
    let part = formula === undefined || range ? isIn : undefined;
    if (range) {
      part = { row, column };
      if (range.top !== range.bottom || range.left !== range.right) this.#filled.push({ range, ...part });
    }
    const text = typeof value === 'string' ? value : isRichText(value) ? plainText(value) : undefined, mark = cellMark(extra);
    const type = value === undefined || text !== undefined ? RECORD.FmlaString : typeof value === 'number' ? RECORD.FmlaNum
      : typeof value === 'boolean' ? RECORD.FmlaBool : RECORD.FmlaError;
    records.record(type, (out) => {
      start(out);
      if (type === RECORD.FmlaString) writeText(out, text ?? '');
      else if (typeof value === 'number') out.f64(value);
      else out.u8(typeof value === 'boolean' ? Number(value) : errorCode((value as { readonly error: string }).error));
      out.u16(value === undefined || mark.includes(CALCULATE_CELL) ? ALWAYS_CALCULATE : 0);
      if (part) out.u32(5).u8(PART_OF_ARRAY).u32(part.row).u32(4).u32(part.column);
      else writeTokens(out, tokens);
    });
    if (range) records.record(RECORD.ArrFmla, (out) => writeTokens(writeRange(out, range).u8(mark.includes(CALCULATE_ARRAY) ? 1 : 0), tokens));
    return true;
  }
}

const writeTokens = (out: Writer, { tokens, extra }: Tokens): Writer =>
  out.u32(tokens.length).bytes(tokens).u32(extra.length).bytes(extra);

function writeTable(out: Writer, range: CellRange, { rowInput, columnInput }: DataTable): void {
  const isBoth = rowInput !== undefined && columnInput !== undefined;
  const places = [rowInput ?? columnInput, isBoth ? columnInput : undefined].map((name) =>
    (name === undefined ? undefined : parseCell(name)));
  writeRange(out, range);
  for (const place of places) out.u32(place?.row ?? 0).u32(place?.column ?? 0);
  const lost = (i: number): number => ((i === 0 || isBoth) && !places[i] ? 4 << i : 0);
  out.u8((rowInput !== undefined ? 1 : 0) | (isBoth ? 2 : 0) | lost(0) | lost(1));
}
