// The cells of a sheet, with its rows and columns. These are most of a file, so they are read from its bytes as they
// lie there, without a reader for each record.
import { isEmpty } from '../../../core/text/text.ts';
import { markOf } from '../../cell-mark.ts';
import { internFormat } from '../../format.ts';
import { type GridBuilder, MAX_COLUMNS } from '../../grid.ts';
import type { Cell, CellFormat, CellValue, ColumnInfo, DataTable, RowInfo } from '../../model.ts';
import { cellName, rangeName } from '../../refs.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { readFormula, type Links } from '../../biff/formula/read.ts';
import { cellError, fromRk } from '../../../core/ole/biff/values.ts';
import { RECORD, type Records } from '../../../core/ole/biff/records.ts';
import { readRuns } from '../../../core/ole/biff/text.ts';
import type { Context } from './context.ts';
import { cellText } from './strings.ts';
import type { StyleReader } from './styles.ts';

export interface CellNeeds {
  readonly grid: GridBuilder;
  readonly links: Links;
  readonly styles: StyleReader;
  readonly strings: readonly CellValue[];
  readonly formats: readonly (CellFormat | undefined)[];
  readonly phonetics?: ReadonlyMap<number, string>;            // of the strings, as XML
  readonly where: string;
  hidesRows(): boolean;                                        // those that the file does not have: that one is there means that it shows
}

const THICK_TOP = 0x10000000, THICK_BOTTOM = 0x20000000; // of a row
const PLAIN = internFormat({});            // of a cell that does not look as its row or column says
const SHARED_OR_ARRAY = 0x01, IN_TABLE = 0x02;                 // what the formula of a cell can be instead of its own
const CALCULATE = 1;                       // an empty text with this is no result yet

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
// A formula that several cells have, each with its own places in it.
interface Shared { readonly data: Uint8Array; readonly at: number; readonly size: number; readonly end: number }

export class CellReader {
  readonly #context: Context;
  readonly #needs: CellNeeds;
  readonly #shared = new Map<number, Shared>();
  readonly #formattedColumns: (readonly [from: number, to: number])[] = [];
  // rows that are alike
  #run: { readonly at: number; count: number; readonly key: number; readonly height: number; readonly info: RowInfo } | undefined;
  readonly #ownFormats = new Set<number>();
  readonly #widths: ColumnInfo[] = [];     // of Excel 2, where the looks of columns come after them
  #xf = 0;                                 // before a cell of Excel 2, if its number did not fit
  #damaged = 0;                            // formulas
  #lost = 0;                               // cells

  constructor(context: Context, needs: CellNeeds) {
    this.#context = context;
    this.#needs = needs;
  }

  // Takes the record if it is one of a cell, a row or a column.
  read(records: Records): boolean {
    const { view, at, end } = records;
    if (end - at < 4) return false;
    try {
      return this.#take(records);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      if (!this.#lost++) {
        this.#context.warn('A cell is damaged',
          `${this.#needs.where}!${cellName(view.getUint16(at, true), view.getUint16(at + 2, true) & 0x3fff)}`);
      }
      return true;
    }
  }

  #take(records: Records): boolean {
    const { type, view, at, end } = records;
    const biff2 = this.#isOld(records), data = at + (biff2 ? 7 : 6);
    switch (type) {
      case RECORD.LabelSst: {
        const index = view.getUint32(at + 6, true), value = this.#needs.strings[index];
        const phonetic = this.#needs.phonetics?.get(index);
        if (value !== undefined) this.#put(records, phonetic ? { value, extra: phonetic } : { value });
        break;
      }
      case RECORD.RK: this.#put(records, { value: fromRk(view.getInt32(at + 6, true)) }); break;
      case RECORD.Number: this.#put(records, { value: view.getFloat64(data, true) }); break;
      case RECORD.MulRk: {
        const row = view.getUint16(at, true);
        for (let from = at + 4, column = view.getUint16(at + 2, true); from + 6 <= end - 2; from += 6, column++) {
          this.#place(row, column, this.#formatOf(view.getUint16(from, true)), { value: fromRk(view.getInt32(from + 2, true)) });
        }
        break;
      }
      case RECORD.Blank: this.#put(records, {}); break;
      case RECORD.MulBlank: {
        const row = view.getUint16(at, true);
        for (let from = at + 4, column = view.getUint16(at + 2, true); from + 2 <= end - 2; from += 2, column++) {
          this.#place(row, column, this.#formatOf(view.getUint16(from, true)), {});
        }
        break;
      }
      case RECORD.Formula: this.#formula(records, biff2); break;
      case RECORD.Label: case RECORD.RString: this.#label(records, biff2); break;
      case RECORD.BoolErr:
        this.#put(records, { value: view.getUint8(data + 1) ? cellError(view.getUint8(data)) : view.getUint8(data) !== 0 });
        break;
      case INTEGER:
        if (!biff2) return false;
        this.#put(records, { value: view.getUint16(data, true) });
        break;
      case RECORD.IXFE: this.#xf = view.getUint16(at, true); break;
      case RECORD.Row: this.#row(records, biff2); break;
      case RECORD.ColInfo: this.#column(records); break;
      case RECORD.ColWidth:
        if (this.#context.biff > 2) return false;
        this.#oldWidths(view.getUint8(at), view.getUint8(at + 1), widthInfo(view.getUint16(at + 2, true)));
        break;
      case COLUMN_DEFAULT:
        if (this.#context.biff > 2) return false;
        this.#oldColumns(records);
        break;
      default: return false;
    }
    return true;
  }

  end(): void {
    this.#closeRun();
    if (this.#damaged) {
      this.#context.warn(`${this.#damaged} formulas could not be read; their results are kept`, this.#needs.where);
    }
  }

  // ---- values ----

  #put(records: Records, cell: Mutable<Cell>): void {
    const { view, at } = records, row = view.getUint16(at, true), column = view.getUint16(at + 2, true);
    this.#place(row, column, this.#isOld(records) ? this.#oldFormat(view, at + 4) : this.#formatOf(view.getUint16(at + 4, true)),
      cell);
  }

  #place(row: number, column: number, format: CellFormat | undefined, cell: Mutable<Cell>): void {
    if (format) cell.format = format;
    else if (cell.value === undefined && cell.formula === undefined
      && (this.#ownFormats.has(row) || this.#formattedColumns.some(([from, to]) => column >= from && column <= to))) {
      cell.format = PLAIN;
    }
    this.#needs.grid.cell(row, column, cell);
  }

  // Whether the record has the form it had in Excel 2. Some programs write such cells into later files.
  #isOld({ number }: Records): boolean { return number <= OLD_CELLS || (this.#context.biff === 2 && number < 0x100); }

  #formatOf(xf: number): CellFormat | undefined { return this.#needs.formats[xf & 0xfff]; }

  // Cells of Excel 2 have their look with them, or the number of an XF; if that is 63, a record before the cell has it.
  #oldFormat(view: DataView, at: number, beyond = this.#xf): CellFormat | undefined {
    const bits = view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);
    const xf = (bits & 63) === 63 ? beyond : bits & 63;
    if (xf < this.#needs.formats.length) return this.#needs.formats[xf];
    if (!this.#old.has(bits)) this.#old.set(bits, this.#needs.styles.old(bits));
    return this.#old.get(bits);
  }
  readonly #old = new Map<number, CellFormat | undefined>();

  #label(records: Records, biff2: boolean): void {
    const { type } = records, { text, biff } = this.#context, place = this.#place.bind(this), { styles } = this.#needs;
    const { view, at } = records, row = view.getUint16(at, true), column = view.getUint16(at + 2, true);
    const format = biff2 ? this.#oldFormat(view, at + 4) : this.#formatOf(view.getUint16(at + 4, true));
    const reader = records.reader().skip(biff2 ? 7 : 6);
    const string = biff2 ? text.short(reader) : text.long(reader);
    if (type !== RECORD.RString || reader.left < 1) return place(row, column, format, { value: string });
    const runs: (readonly [number, number])[] = [];
    if (biff === 8) runs.push(...readRuns(reader, reader.u16()));
    else for (let count = reader.u8(); count > 0 && reader.left >= 2; count--) runs.push([reader.u8(), reader.u8()]);
    place(row, column, format, { value: cellText({ text: string, runs }, (index) => styles.font(index)) });
  }

  // ---- formulas ----

  #formula(records: Records, biff2: boolean): void {
    const { view, at, end, data } = records, { biff } = this.#context;
    const row = view.getUint16(at, true), column = view.getUint16(at + 2, true);
    const format = biff2 ? this.#oldFormat(view, at + 4) : this.#formatOf(view.getUint16(at + 4, true));
    const result = at + (biff2 ? 7 : 6), cell: Mutable<Cell> = {};
    const special = view.getUint16(result + 6, true) === 0xffff ? view.getUint8(result) : -1;
    if (special < 0) cell.value = view.getFloat64(result, true);
    else if (special === 1) cell.value = view.getUint8(result + 2) !== 0;
    else if (special === 2) cell.value = cellError(view.getUint8(result + 2));
    else if (special === 3 && !(view.getUint8(result + 8) & CALCULATE)) cell.value = '';
    const start = result + (biff2 ? 9 : biff < 5 ? 10 : 14), size = biff2 ? view.getUint8(start) : view.getUint16(start, true);
    const from = start + (biff2 ? 1 : 2);
    const token = size > 0 && from < end ? view.getUint8(from) : 0;
    // What the formula is part of, if it is the first cell of that, and its result, if that is a text, come next.
    let owner: Shared | undefined, whole = false;
    for (;;) {
      const next = records.following;
      if (next === RECORD.String && special === 0) {
        records.move();
        const reader = records.reader();
        cell.value = reader.left ? this.#context.biff === 2 ? this.#context.text.short(reader) : this.#context.text.long(reader)
          : '';
      } else if (next === RECORD.ShrFmla) {
        records.move();
        owner = this.#readShared(records);
        this.#shared.set((row << 8) | column, owner);
      } else if (next === RECORD.Array) {
        records.move();
        whole = (records.view.getUint8(records.at + 6) & CALCULATE) !== 0;
        this.#readArray(records, cell, row, column);
      } else if (next === RECORD.Table || (biff === 2 && (next === TABLE_2 || next === BOTH_2))) {
        records.move();
        cell.table = readTable(records);
      } else break;
    }
    if (cell.formula === undefined && !cell.table) {
      if (token === SHARED_OR_ARRAY) {
        const shared = owner
          ?? this.#shared.get((view.getUint16(from + 1, true) << 8)
            | (biff === 2 ? view.getUint8(from + 3) : view.getUint16(from + 3, true)));
        if (shared) this.#text(cell, shared.data, shared.at, shared.size, shared.end, row, column, true);
      } else if (token !== IN_TABLE && size > 0) this.#text(cell, data, from, size, end, row, column, false);
    }
    if (cell.formula !== undefined || cell.table) {
      const calculate = cell.value !== undefined && (view.getUint8(result + 8) & CALCULATE) !== 0;
      if (calculate || whole) cell.extra = markOf(undefined, undefined, calculate, whole);
    }
    this.#place(row, column, format, cell);
  }

  #text(
    cell: Mutable<Cell>, data: Uint8Array, at: number, size: number, end: number, row: number, column: number, wraps: boolean,
  ): void {
    try {
      cell.formula = readFormula(new Reader(data, at, Math.min(at + size, end)), new Reader(data, Math.min(at + size, end), end),
        this.#needs.links, { row, column }, wraps);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      this.#damaged++;
    }
  }

  // Behind the range: two bytes, and the size of the formula.
  #readShared(records: Records): Shared {
    const reader = records.reader(), size = reader.skip(8).u16();
    return { data: reader.data, at: reader.at, size, end: reader.end };
  }

  #readArray(records: Records, cell: Mutable<Cell>, row: number, column: number): void {
    const { biff } = this.#context, reader = records.reader(), top = reader.u16(), bottom = reader.u16(), left = reader.u8();
    const right = reader.u8();
    const size = biff === 2 ? reader.skip(1).u8() : reader.skip(biff < 5 ? 2 : 6).u16();
    this.#text(cell, reader.data, reader.at, size, reader.end, row, column, false);
    if (cell.formula !== undefined) cell.array = rangeName({ top, bottom, left, right });
  }

  // ---- rows and columns ----

  #row({ view, at, end }: Records, biff2: boolean): void {
    const row = view.getUint16(at, true), height = view.getUint16(at + 6, true);
    if (biff2) return this.#oldRow(row, height, end - at >= 18 && view.getUint8(at + 10) ? this.#rowFormat(view, at) : undefined);
    if (end - at < 16) return;
    const flags = view.getUint32(at + 12, true), key = flags & (0x0fff00f7 | THICK_TOP | THICK_BOTTOM);
    const run = this.#run;
    if (run && run.key === key && run.height === height && run.at + run.count === row) run.count++;
    else {
      this.#closeRun();
      const format = flags & 0x80 ? this.#formatOf((flags >>> 16) & 0xfff) ?? (this.#formattedColumns.length ? PLAIN : undefined)
        : undefined;
      this.#run = { at: row, count: 1, key, height, info: {
        ...(height & 0x7fff && !(height & 0x8000) && { height: (height & 0x7fff) / 20 }), ...(flags & 0x40 && { custom: true }),
        ...(flags & 0x20 && { hidden: true }),
        ...(flags & 7 && { level: flags & 7 }), ...(flags & 0x10 && { collapsed: true }),
        ...(flags & THICK_TOP && { thickTop: true }), ...(flags & THICK_BOTTOM && { thickBottom: true }), ...(format && { format }),
      } };
    }
    if (this.#run?.info.format) this.#ownFormats.add(row);
  }

  // In Excel 2 the height of a row is always there, with a bit if nobody has set it.
  #oldRow(row: number, height: number, format: CellFormat | undefined): void {
    this.#needs.grid.rows(row, 1, {
      ...(height & 0x7fff && { height: (height & 0x7fff) / 20 }), ...(!(height & 0x8000) && { custom: true }), ...(format && { format }),
    });
    if (format) this.#ownFormats.add(row);
  }

  // The number of the XF has a place of its own; the 3 bytes before it count where the file has no XFs.
  #rowFormat(view: DataView, at: number): CellFormat | undefined {
    const xf = view.getUint16(at + 16, true), { formats } = this.#needs;
    return xf < formats.length ? formats[xf] : this.#oldFormat(view, at + 13, xf);
  }

  #oldWidths(first: number, last: number, info: ColumnInfo): void {
    this.#needs.grid.columns(first, last - first + 1, info);
    for (let column = first; column <= last; column++) this.#widths[column] = info;
  }

  #oldColumns({ view, at, end }: Records): void {
    const first = view.getUint16(at, true), last = Math.min(view.getUint16(at + 2, true), 256) - 1;
    for (let column = first, from = at + 4; column <= last && from + 3 <= end; column++, from += 3) {
      const format = this.#oldFormat(view, from);
      if (!format) continue;
      this.#needs.grid.columns(column, 1, { ...this.#widths[column], format });
      this.#formattedColumns.push([column, column]);
    }
  }

  #closeRun(): void {
    const run = this.#run;
    if (run && (this.#needs.hidesRows() || !isEmpty(run.info))) this.#needs.grid.rows(run.at, run.count, run.info);
    this.#run = undefined;
  }

  #column({ view, at, end }: Records): void {
    if (end - at < 10) return;
    // Col256U: 256 includes the default for columns beyond IV, also after deleting a column.
    const first = view.getUint16(at, true), through = view.getUint16(at + 2, true);
    const last = through === 256 ? MAX_COLUMNS - 1 : Math.min(through, 255);
    const flags = view.getUint16(at + 8, true), format = this.#formatOf(view.getUint16(at + 6, true));
    const info: ColumnInfo = {
      ...widthInfo(view.getUint16(at + 4, true), (flags & 2) !== 0), ...(flags & 1 && { hidden: true }),
      ...(flags & 4 && { bestFit: true }),
      ...(flags & 0x700 && { level: (flags >> 8) & 7 }), ...(flags & 0x1000 && { collapsed: true }), ...(format && { format }),
    };
    if (last < first) return;
    this.#needs.grid.columns(first, last - first + 1, info);
    if (format) this.#formattedColumns.push([first, last]);
  }
}

const OLD_CELLS = 0x05, INTEGER = 0x02, COLUMN_DEFAULT = 0x20, TABLE_2 = 0x36, BOTH_2 = 0x37; // of Excel 2 only
const widthInfo = (width: number, isCustom = true): ColumnInfo => ({ width: width / 256, ...(isCustom && { custom: true }) });

function readTable(records: Records): DataTable {
  const { number } = records, reader = records.reader(), top = reader.u16(), bottom = reader.u16(), left = reader.u8();
  const right = reader.u8();
  const flags = number === RECORD.Table ? reader.u16() : (reader.u16() >> 8 ? 4 : 0) | (number === BOTH_2 ? 8 : 0);
  const place = (gone: number): string => {
    const row = reader.u16(), column = reader.u16();
    return flags & gone ? '#REF!' : cellName(row, column & 0xff);
  };
  const range = rangeName({ top, bottom, left, right }), first = place(0x10);
  if (flags & 8) return { range, rowInput: first, columnInput: place(0x20) };
  return { range, ...(flags & 4 ? { rowInput: first } : { columnInput: first }) };
}
