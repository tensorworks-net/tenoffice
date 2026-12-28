// Quattro Pro from version 9 on (.qpw), a stream in a compound file. The text of all cells is in one list, and cells come column by
// column, many in one record: those that are alike, or that grow by the same step, only once.
import { Reader } from '../../core/ole/biff/bytes.ts';
import { fromRk } from '../../core/ole/biff/values.ts';
import { decode } from '../../core/package/encoding.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { Book, eachRecord, locked, loseFormulas, type OldReadOptions, type Side } from '../lotus/book.ts';
import { double } from '../lotus/numbers.ts';
import type { Scalar, Workbook } from '../model.ts';
import { numberOfWord, translated } from './numbers.ts';
import { SIDES } from './windows.ts';

const RECORD = {
  end: 0x02, password: 0x04, ownFormat: 0x08, styles: 0x0a, strings: 0x407, sheet: 0x601, sheetEnd: 0x602, usualWidth: 0x631, width: 0x633, widths: 0x635, merge: 0x61d,
  column: 0xa01, columnEnd: 0xa02, cells: 0xc01, text: 0xc02,
} as const;
const HAS_LOOKS = 2;                       // of a text: more about its characters follows
const WIDTH = 20;                          // twips

export function readQpw(data: Uint8Array, options: OldReadOptions): Workbook {
  const book = new Book(options), own = new Map<number, string>(), styles: { readonly format: number; readonly side?: Side }[] = [], strings: string[] = [];
  let sheet = -1, column = -1, isWhole = false;
  const { encoding = 'windows-1252' } = options, textOf = (record: Reader): string => {
    const length = record.u16(), flags = record.u8(), text = decode(record.bytes(length), encoding);
    if (record.left) record.skip(1);       // a zero
    if (flags & HAS_LOOKS) record.skip(Math.max(0, record.u16() - 2));
    return text;
  };
  const put = (row: number, value: Scalar | undefined, style: number): void => {
    const { format, side } = styles[style] ?? { format: 0 };
    if (row < MAX_ROWS) book.put(book.page(sheet), row, column, value, numberOfWord(format, own), side);
  };
  const look = new Map<number, number>();  // of the rows with formulas, whose text comes later

  const readCells = (record: Reader): void => {
    for (let row = record.u32(), left = record.skip(4) && record.left; left > 0; left = record.left) {
      const kind = record.u8(), style = kind & 0x80 ? record.u16() : 0, shape = kind & 0x60, type = kind & 0x1f;
      const count = shape ? record.u16() : 1, isSeries = shape === 0x60;
      if (type === BLANK) { row += count; continue; }
      const read = (): Scalar | undefined => {
        switch (type) {
          case 2: return record.u16();
          case 3: return record.i16();
          case 4: return fromRk(record.u32());
          case 5: return double(record.f64());
          case 7: return strings[record.u32() - 1];
          case 8: {
            const value = double(record.f64());
            record.skip(6);
            return value;
          }
          default: throw new RangeError('A cell of an unknown kind'); // whose length nobody knows
        }
      };
      if (type === FORMULA) loseFormulas(book);
      if (isSeries) {
        const first = read(), step = type === 2 ? record.i16() : read(), made = book.repeat(Math.max(0, Math.min(count, MAX_ROWS - row)));
        for (let i = 0; i < made; i++) put(row + i, typeof first === 'number' && typeof step === 'number' ? first + i * step : first, style);
        row += count;
      } else for (let i = 0; i < count; i++, row++) {
        put(row, read(), style);
        if (type === FORMULA) look.set(row, style);
      }
    }
  };

  eachRecord(data, 0, (given, record) => {
    const type = given & 0x7fff;
    if (type === RECORD.end) return isWhole = true;
    if (type === RECORD.password) locked();
    else if (type === RECORD.ownFormat) {
      const id = record.u16(), format = translated(decode(record.skip(2).bytes(record.left), encoding).replace(/\0.*$/s, ''));
      if (format) own.set(id, format);
    } else if (type === RECORD.styles) readStyles(record, styles);
    else if (type === RECORD.strings) for (let left = record.u32(), more = record.skip(8) && record.left; left > 0 && more > 0; left--, more = record.left) strings.push(textOf(record));
    else if (type === RECORD.sheet) {
      sheet = record.u16();
      const page = book.page(sheet), name = textOf(record.skip(16));
      if (name) page.name = name;
    } else if (type === RECORD.sheetEnd) sheet = -1;
    else if (sheet < 0) return false;
    else if (type === RECORD.column) {
      column = record.u16();
      look.clear();
    } else if (type === RECORD.columnEnd) column = -1;
    else if (type === RECORD.usualWidth) book.page(sheet).width = book.points((record.u16() & 0x7fff) / WIDTH);
    else if (type === RECORD.width || type === RECORD.widths) {
      const from = record.u32(), to = type === RECORD.width ? from : record.u32(), width = (record.u16() & 0x7fff) / WIDTH, info = width ? { width: book.points(width) } : { hidden: true };
      const made = book.repeat(Math.max(0, Math.min(to, MAX_COLUMNS - 1) - from + 1));
      for (let i = 0; i < made; i++) book.page(sheet).column(from + i, info);
    } else if (type === RECORD.merge) {
      const left = record.u32(), right = record.u32(), top = record.u32(), bottom = record.u32();
      book.merge(book.page(sheet), { top, left, bottom, right });
    } else if (type === RECORD.cells && column >= 0) readCells(record);
    else if (type === RECORD.text && column >= 0) {
      const row = record.skip(2).u32();
      put(row, textOf(record), look.get(row) ?? 0);
    }
    return false;
  }, lengthOf);
  return book.build(isWhole);
}
const BLANK = 1, FORMULA = 8;

// Long ones have a bit in their number, and four bytes for the length.
const lengthOf = (view: DataView, at: number): { length: number; head: number } =>
  (view.getUint16(at, true) & 0x8000 && at + 6 <= view.byteLength ? { length: view.getUint32(at + 2, true), head: 6 } : { length: view.getUint16(at + 2, true), head: 4 });

const SHORTEST_STYLE = 30;
function readStyles(record: Reader, styles: { format: number; side?: Side }[]): void {
  const count = record.u32(), size = Math.floor(record.left / Math.max(1, count));
  if (size < SHORTEST_STYLE) return;
  for (let i = 0; i < count; i++) {
    const style = record.sub(size), format = style.skip(2).u16();
    styles.push({ format, side: SIDES[style.u16() & 7] });
  }
}
