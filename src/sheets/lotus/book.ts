// A workbook as the spreadsheets before Excel wrote it down: cell after cell, each with its sheet, its row and its column.
// Lotus 1-2-3, Quattro Pro and Works all did it this way, so what they have in common is here.
import type { ReadOptions } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { Allowance, limit } from '../../core/limits.ts';
import { Reader } from '../../core/ole/biff/bytes.ts';
import { richText } from '../../core/text/text.ts';
import { createWorkbook, sheetName, type NewSheet } from '../create.ts';
import { internFormat } from '../format.ts';
import { soundMerges } from '../edit/ranges.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { CellAlign, CellComment, CellFormat, ColumnInfo, Scalar, Workbook } from '../model.ts';
import { cellName, columnName, rangeName } from '../refs.ts';
import { COLUMN_UNIT, widthOfPoints } from '../widths.ts';

export type Side = CellAlign['horizontal'];

export interface OldReadOptions extends ReadOptions {
  readonly encoding?: string; // of the text, a name that TextDecoder knows. Default: what the program used
}

export const NOT_AVAILABLE: Scalar = { error: '#N/A' }, WRONG: Scalar = { error: '#VALUE!' };

const MOST_SHEETS = 1024;                  // 1-2-3 and Quattro Pro have 256, later ones of Corel more

// What a file says of a sheet, in whatever order.
export class Page {
  readonly grid: GridBuilder;
  readonly columns = new Map<number, ColumnInfo>();
  readonly comments: CellComment[] = [];
  readonly merges: string[] = [];
  readonly merged = new Map<number, number>(); // the last row of the lowest of them in each column
  name?: string;
  isHidden = false;
  width?: number;                          // of the other columns

  constructor(room: Allowance) { this.grid = new GridBuilder(room); }

  column(at: number, info: ColumnInfo): void {
    if (at < MAX_COLUMNS) this.columns.set(at, { ...this.columns.get(at), ...info });
  }

  // A bit for each column.
  hide(record: Reader): void {
    for (let at = 0; record.left > 0; at += 8) {
      const bits = record.u8();
      for (let bit = 0; bit < 8; bit++) if (bits & (1 << bit)) this.column(at + bit, { hidden: true });
    }
  }

  comment(row: number, column: number, text: string): void {
    if (row < MAX_ROWS && column < MAX_COLUMNS && text) this.comments.push({ id: `comment${this.comments.length + 1}`, cell: cellName(row, column), text: richText(text) });
  }
}

export class Book {
  readonly #pages: Page[] = [];
  readonly #formats = new Map<string, CellFormat>();
  readonly #lost = new Set<string>();
  readonly #options: OldReadOptions;
  #isMeasured = false;
  #isEmpty = true;
  #left = limit('repeated');
  readonly #room: Allowance;

  constructor(options: OldReadOptions) { [this.#options, this.#room] = [options, new Allowance('cells', options)]; }

  // Sheets are there as soon as one after them is.
  page(index: number): Page {
    if (index >= MOST_SHEETS) throw new RangeError('There are not so many sheets');
    while (this.#pages.length <= index) this.#pages.push(new Page(this.#room));
    return this.#pages[index]!;
  }

  get count(): number { return this.#pages.length; }

  put(page: Page, row: number, column: number, value: Scalar | undefined, number?: string, side?: Side): void {
    if (value === undefined) return;
    this.#isEmpty = false;
    const format = this.#format(number, side);
    page.grid.cell(row, column, { value, ...(format && { format }) });
  }

  #format(number: string | undefined, side: Side): CellFormat | undefined {
    if (number === undefined && side === undefined) return undefined;
    const key = `${side ?? ''} ${number ?? ''}`, known = this.#formats.get(key);
    if (known) return known;
    const format = internFormat({ ...(number !== undefined && { number }), ...(side && { align: { horizontal: side } }) });
    this.#formats.set(key, format);
    return format;
  }

  // The width of a column for so many characters, as Excel counts them: with the room beside the text. Files that have lengths
  // instead give them in points, and all of their columns with them.
  characters(count: number): number { return Math.trunc((count + 5 / 7) * 256) / 256; }
  points(length: number): number {
    this.#isMeasured = true;
    return widthOfPoints(length);
  }

  // A few bytes can stand for a whole column. How many there may be of so many cells or columns that are only said to be there.
  repeat(count: number): number {
    const made = Math.min(count, this.#left);
    this.#left -= made;
    if (made < count) this.lose('The file repeats more than there is room for: something is missing');
    return made;
  }

  // They come from top to bottom. What begins inside of another one is no merged cell.
  merge(page: Page, range: CellRange): void {
    const { top, left, bottom, right } = range;
    if (top > bottom || left > right || (top === bottom && left === right) || bottom >= MAX_ROWS || right >= MAX_COLUMNS || (page.merged.get(left) ?? -1) >= top) return;
    const width = right - left + 1;
    if (this.repeat(width) < width) return;
    for (let column = left; column <= right; column++) page.merged.set(column, Math.max(bottom, page.merged.get(column) ?? 0));
    page.merges.push(rangeName(range));
  }

  // Said once for all of the file.
  lose(message: string): void {
    if (!this.#lost.has(message)) this.#options.onWarning?.({ message });
    this.#lost.add(message);
  }

  build(isWhole: boolean): Workbook {
    if (!isWhole && this.#isEmpty) throw new DocumentError('damaged', 'The file ends before its first cell');
    if (!isWhole) this.lose('The file ends too early: cells may be missing');
    if (!this.#pages.length) this.page(0);
    const names: string[] = [];
    // Those without a name are called by their letter, as in all of these programs, unless there is only one.
    const sheets = this.#pages.map((page, index): NewSheet => {
      const name = sheetName(page.name || (this.#pages.length > 1 ? columnName(index) : 'Sheet1'), names);
      names.push(name);
      for (const [at, info] of [...page.columns].sort(([a], [b]) => a - b)) page.grid.columns(at, 1, info);
      return {
        name, grid: page.grid.build(),
        ...(page.isHidden && { state: 'hidden' as const }),
        ...(page.width !== undefined && { defaults: { columnWidth: page.width } }),
        ...(page.merges.length > 0 && { merges: soundMerges(page.merges) }),
        ...(page.comments.length > 0 && { comments: page.comments }),
      };
    });
    return createWorkbook({ sheets, ...(this.#isMeasured && { columnUnit: COLUMN_UNIT }) });
  }
}

// ---- records ----

const FORMULAS = 'Formulas are here with their results only';
export const loseFormulas = (book: Book): void => book.lose(FORMULAS);

// Goes from record to record: a number, a length and as many bytes. `take` returns true at the last. A record that is too
// short for what it should say costs what it says.
export function eachRecord(data: Uint8Array, start: number, take: (type: number, record: Reader, at: number) => boolean | void, lengthOf = shortLength): void {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let at = start; at + 4 <= data.length;) {
    const { length, head } = lengthOf(view, at), type = view.getUint16(at, true), end = Math.min(at + head + length, data.length);
    try {
      if (take(type, new Reader(data, at + head, end), at)) return;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    at = at + head + length;
  }
}
const shortLength = (view: DataView, at: number): { length: number; head: number } => ({ length: view.getUint16(at + 2, true), head: 4 });

export const locked = (): never => { throw new DocumentError('unsupported', 'The file has a password, which is not supported for this format'); };
