// The cells of a sheet with its rows and columns. These are most of a file, so they are read from its bytes as they lie
// there, without a reader for each record, and go straight into the grid.
import { child, elements, type XmlElement } from '../../../core/package/xml.ts';
import { isEmpty } from '../../../core/text/text.ts';
import { markOf } from '../../cell-mark.ts';
import { internFormat } from '../../format.ts';
import type { Cell, DataTable, RowInfo } from '../../model.ts';
import { cellName, rangeName } from '../../refs.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { readFormula, type Links } from '../../biff/formula/read.ts';
import { cellError, fromRk } from '../../../core/ole/biff/values.ts';
import type { CellSink } from '../../xlsx/cells.ts';
import { isYes } from '../../xlsx/fields.ts';
import { readPhonetics, readText } from '../../xlsx/strings.ts';
import { readRange, type Book, type Building } from '../fields.ts';
import { RECORD, type Records } from '../records.ts';
import { readRich } from '../shapes/styles.ts';

const PLAIN = internFormat({});            // of a cell that does not look as its row or column says
const SHARED_OR_ARRAY = 0x01, IN_TABLE = 0x02;                 // what the formula of a cell can be instead of its own
export const ALWAYS_CALCULATE = 2;         // of a formula: so also if its result is not known
const CELL = 8;                            // bytes before the value: the column, the format

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface Shared { readonly at: number; readonly size: number; readonly end: number } // where a formula of several cells is

export class CellReader {
  readonly #sink: CellSink;
  readonly #links: Links;
  readonly #book: Pick<Book, 'font'>;
  readonly #warn: (message: string) => void;
  readonly #shared = new Map<number, Shared>();
  readonly #formattedColumns: (readonly [from: number, to: number])[] = [];
  // rows that are alike
  #run: { readonly at: number; count: number; readonly key: number; readonly xf: number; readonly info: RowInfo } | undefined;
  #row = 0;
  #usualHeight = 0;                        // of rows, in twentieths of a point
  #keepRows: 'all' | 'empty' | undefined;  // even an empty row can differ from one not in the file in visibility or height
  #cellMetadata: number | undefined;
  #table: DataTable | undefined;
  #valueMetadata: number | undefined;
  #damaged = 0;                            // formulas
  #lost = 0;                               // cells

  constructor(sink: CellSink, links: Links, book: Pick<Book, 'font'>, warn: (message: string) => void) {
    this.#sink = sink;
    this.#links = links;
    this.#book = book;
    this.#warn = warn;
  }

  // From the record that begins the cells to the one that ends them. `sheet` has what stands before.
  read(records: Records, sheet: XmlElement): void {
    for (const { attributes: { min, max, style = '0' } } of elements(child(sheet, 'x:cols'), 'x:col')) {
      const format = this.#sink.formats[Number(style)];
      if (format) this.#formattedColumns.push([Number(min) - 1, Number(max) - 1]);
      if (format?.font || format?.style) this.#keepRows = 'empty';
    }
    const { defaultRowHeight, zeroHeight } = child(sheet, 'x:sheetFormatPr')?.attributes ?? {};
    this.#usualHeight = Math.round((Number(defaultRowHeight) || USUAL_HEIGHT) * 20);
    if (isYes(zeroHeight)) this.#keepRows = 'all';
    while (records.move() && records.type !== RECORD.EndSheetData) {
      try {
        this.#take(records);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        this.#lost++;
      }
    }
    this.#closeRun();
    if (this.#lost) this.#warn(`${this.#lost} cells are damaged`);
    if (this.#damaged) this.#warn(`${this.#damaged} formulas could not be read; their results are kept`);
  }

  #take(records: Records): void {
    const { type, view, at, data } = records, value = at + CELL;
    switch (type) {
      case RECORD.RowHdr: this.#openRow(records); break;
      case RECORD.CellBlank: this.#put(records, {}); break;
      case RECORD.CellRk: this.#put(records, { value: fromRk(view.getInt32(value, true)) }); break;
      case RECORD.CellReal: this.#put(records, { value: view.getFloat64(value, true) }); break;
      case RECORD.CellIsst: {
        const index = view.getUint32(value, true), text = this.#sink.strings[index] ?? '';
        const phonetics = this.#sink.phonetics?.get(index);
        this.#put(records, phonetics === undefined ? { value: text } : { value: text, extra: phonetics });
        break;
      }
      case RECORD.CellBool: this.#put(records, { value: data[value] !== 0 }); break;
      case RECORD.CellError: this.#put(records, { value: cellError(view.getUint8(value)) }); break;
      case RECORD.CellSt: {
        const reader = new Reader(data, value, records.end);
        this.#put(records, { value: reader.utf16(reader.u32()) });
        break;
      }
      case RECORD.CellRString: {
        const item: Building = { name: 'x:is', attributes: {}, children: [] };
        readRich(new Reader(data, value, records.end), item, this.#book);
        const phonetics = readPhonetics(item, this.#sink.fontOf);
        this.#put(records, { value: readText(item), ...(phonetics && { extra: phonetics }) });
        break;
      }
      case RECORD.FmlaNum: this.#formula(records, view.getFloat64(value, true), value + 8); break;
      case RECORD.FmlaBool: this.#formula(records, data[value] !== 0, value + 1); break;
      case RECORD.FmlaError: this.#formula(records, cellError(view.getUint8(value)), value + 1); break;
      case RECORD.FmlaString: {
        const reader = new Reader(data, value, records.end), text = reader.utf16(reader.u32());
        const isUnknown = !text && (data[reader.at]! & ALWAYS_CALCULATE) !== 0;
        this.#formula(records, isUnknown ? undefined : text, reader.at);
        break;
      }
      // of the cell that follows, whose value is there as any other
      case RECORD.Table: this.#table = readTable(records.reader()); break;
      case RECORD.CellMeta: this.#cellMetadata = view.getUint32(at, true); break;
      case RECORD.ValueMeta: this.#valueMetadata = view.getUint32(at, true); break;
    }
  }

  #put(records: Records, cell: Mutable<Cell>, calculate = false, whole = false): void {
    const { view, at } = records, column = view.getUint32(at, true), look = view.getUint32(at + 4, true);
    const format = this.#sink.formats[look & 0xffffff];
    if (format) cell.format = format;
    else if (cell.value === undefined && cell.formula === undefined && !cell.table
      && (this.#run?.info.format || this.#formattedColumns.some(([from, to]) => column >= from && column <= to))) {
      cell.format = PLAIN;
    }
    if (look & 0x1000000) cell.phonetic = true;
    if (this.#table) {
      cell.table = this.#table;
      this.#table = undefined;
    }
    if (this.#cellMetadata !== undefined || this.#valueMetadata !== undefined || calculate || whole) this.#addMetadata(cell, calculate, whole);
    this.#sink.grid.cell(this.#row, column, cell);
    // For column heights a cell already marks this row as present. Keep only the empty rows before it.
    const run = this.#run;
    if (this.#keepRows === 'empty' && run && isEmpty(run.info) && this.#sink.grid.has(this.#row, column)) {
      if (--run.count) this.#closeRun();
      else this.#run = undefined;
    }
  }

  #addMetadata(cell: Mutable<Cell>, calculate: boolean, whole: boolean): void {
    const { errors, pictures, dynamic, keepsMetadata } = this.#sink, cm = this.#cellMetadata, vm = this.#valueMetadata;
    this.#cellMetadata = this.#valueMetadata = undefined;
    const error = vm === undefined ? undefined : errors?.get(vm);
    if (error && typeof cell.value === 'object' && 'error' in cell.value) cell.value = { error };
    const picture = vm === undefined ? undefined : pictures?.get(vm);
    if (picture) cell.picture = picture;
    if (cm !== undefined && cell.array !== undefined && dynamic?.has(cm)) cell.dynamic = true;
    const mark = markOf(keepsMetadata && !cell.dynamic ? cm : undefined, keepsMetadata ? vm : undefined,
      calculate && (cell.formula !== undefined || cell.table !== undefined), whole && cell.array !== undefined);
    if (mark) cell.extra = mark + (cell.extra ?? '');
  }

  // ---- formulas ----

  // `from`: behind the result are flags, and the formula.
  #formula(records: Records, value: Cell['value'], from: number): void {
    const { view, at, end, data } = records, column = view.getUint32(at, true), size = view.getUint32(from + 2, true);
    const start = from + 6, cell: Mutable<Cell> = value === undefined ? {} : { value };
    const token = size > 0 && start < end ? data[start] : 0, behind = start + size + 4; // the size of what belongs to the tokens
    const own = { at: start, size, end };
    let shared: Shared | undefined, whole = false;
    const rest = { data, view, at, end, type: records.type };  // the records that follow it say what it is part of
    for (;;) {
      const next = records.following;
      if (next === RECORD.ShrFmla) {
        records.move();
        shared = formulaAt(records, records.at + 16);
        this.#shared.set(this.#row * 0x4000 + column, shared);
      } else if (next === RECORD.ArrFmla) {
        records.move();
        whole = (records.view.getUint8(records.at + 16) & 1) !== 0;
        this.#text(cell, records.data, formulaAt(records, records.at + 17), column, false);
        if (cell.formula !== undefined) cell.array = rangeName(readRange(records.reader()));
      } else break;
    }
    if (cell.formula === undefined) {
      if (token === SHARED_OR_ARRAY) {
        shared ??= this.#shared.get(view.getUint32(start + 1, true) * 0x4000
          + (behind + 4 <= end ? view.getUint32(behind, true) : column));
        if (shared) this.#text(cell, data, shared, column, true);
      } else if (token !== IN_TABLE && size > 0) this.#text(cell, data, own, column, false);
    }
    this.#put(rest as Records, cell, value !== undefined && (view.getUint8(from) & ALWAYS_CALCULATE) !== 0, whole);
  }

  #text(cell: Mutable<Cell>, data: Uint8Array, { at, size, end }: Shared, column: number, wraps: boolean): void {
    try {
      cell.formula = readFormula(new Reader(data, at, Math.min(at + size, end)),
        new Reader(data, Math.min(at + size + 4, end), end), this.#links, { row: this.#row, column }, wraps);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      this.#damaged++;
    }
  }

  // ---- rows ----

  #openRow({ view, at, data }: Records): void {
    const row = view.getUint32(at, true), xf = view.getUint32(at + 4, true), flags = data[at + 11]!, thick = data[at + 10]! & 3;
    const given = view.getUint16(at + 8, true), height = given === this.#usualHeight && !(flags & CUSTOM) ? 0 : given;
    this.#row = row;
    const key = height + ((flags & 0x7f) | (thick << 7)) * 0x10000, isFormatted = (flags & FORMATTED) !== 0, run = this.#run;
    if (run && run.key === key && run.xf === (isFormatted ? xf : 0) && run.at + run.count === row) {
      run.count++;
      return;
    }
    this.#closeRun();
    const format = isFormatted ? this.#sink.formats[xf & 0xffffff] ?? (this.#formattedColumns.length ? PLAIN : undefined)
      : undefined;
    this.#run = { at: row, count: 1, key, xf: isFormatted ? xf : 0, info: {
      ...(height && { height: height / 20 }), ...(flags & CUSTOM && { custom: true }), ...(flags & 0x10 && { hidden: true }),
      ...(flags & 7 && { level: flags & 7 }),
      ...(flags & 8 && { collapsed: true }), ...(thick & 1 && { thickTop: true }), ...(thick & 2 && { thickBottom: true }), ...(format && { format }),
    } };
  }

  #closeRun(): void {
    const run = this.#run;
    if (run && (this.#keepRows || !isEmpty(run.info))) this.#sink.grid.rows(run.at, run.count, run.info);
    this.#run = undefined;
  }
}

const CUSTOM = 0x20, FORMATTED = 0x40;
export const USUAL_HEIGHT = 15;            // of a row, in points

// A formula with its size in front.
const formulaAt = ({ view, end }: Records, at: number): Shared => ({
  at: at + 4, size: at + 4 <= end ? view.getUint32(at, true) : 0, end,
});

function readTable(reader: Reader): DataTable {
  const range = rangeName(readRange(reader)), places = [[reader.u32(), reader.u32()], [reader.u32(), reader.u32()]] as const;
  const flags = reader.u8();
  const [
    first, second,
  ] = places.map(([row, column], i) => (flags & (4 << i) ? '#REF!' : cellName(row, column))) as [string, string];
  if (flags & 2) return { range, rowInput: first, columnInput: second };
  return { range, ...(flags & 1 ? { rowInput: first } : { columnInput: first }) };
}
