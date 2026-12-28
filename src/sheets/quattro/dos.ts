// Quattro Pro for DOS (.wq1, .wq2): the records of Lotus 1-2-3 with text that says how long it is, and with records of its own from
// 0xc9 on. Version 5 has several sheets, and styles that cells have by number instead of a format.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { decodeDos } from '../../core/package/dos.ts';
import { decode } from '../../core/package/encoding.ts';
import { Book, eachRecord, locked, loseFormulas, type OldReadOptions } from '../lotus/book.ts';
import { DEFAULT, double, numberOf } from '../lotus/numbers.ts';
import { sideOf } from '../lotus/text.ts';
import type { Scalar, Workbook } from '../model.ts';

const RECORD = {
  end: 0x01, window: 0x07, width: 0x08, integer: 0x0d, number: 0x0e, label: 0x0f, formula: 0x10, text: 0x33, password: 0x4b, hidden: 0x64,
  namedStyle: 0xc9, style: 0xd8, sheet: 0xdc, name: 0xde, pageWidth: 0xe2,
} as const;
export const WITH_SHEETS = 0x5121;
const SHORT_DATES: Readonly<Record<number, string>> = { 4: 'mm/dd/yy', 5: 'mm/dd' };

// Lotus' byte, in which Quattro Pro has found room for two more dates.
const numberFor = (format: number): string | undefined => ((format >> 4) & 7) === 5 ? SHORT_DATES[format & 15] : numberOf(format);

export function readDos(data: Uint8Array, version: number, options: OldReadOptions): Workbook {
  const book = new Book(options), hasSheets = version === WITH_SHEETS, styles = new Map<number, number>();
  let current = 0, usual = DEFAULT, isWhole = false;
  const { encoding } = options, textOf = (record: Reader): string => {
    const bytes = record.bytes(Math.min(record.u8(), record.left));
    return encoding === undefined ? decodeDos(bytes, 437) : decode(bytes, encoding);
  };
  // A formula with text for its result comes with a number that means nothing, and the text after it.
  let last: { sheet: number; row: number; column: number; number: string | undefined } | undefined;

  const readCell = (type: number, record: Reader): void => {
    let format = hasSheets ? DEFAULT : record.u8() & DEFAULT;
    const column = record.u8(), sheet = hasSheets ? record.u8() : record.skip(1) && 0, row = record.u16();
    if (hasSheets) format = styles.get(record.u16()) ?? DEFAULT;
    const number = numberFor(format === DEFAULT ? usual : format), page = book.page(sheet);
    if (type === RECORD.label) {
      const side = sideOf(record.u8());
      book.put(page, row, column, textOf(record), number, side);
      return;
    }
    const value: Scalar = type === RECORD.integer ? record.i16() : double(record.f64());
    book.put(page, row, column, value, number);
    last = { sheet, row, column, number };
    if (type === RECORD.formula) loseFormulas(book);
  };

  eachRecord(data, 0, (type, record) => {
    if (type >= RECORD.integer && type <= RECORD.formula) readCell(type, record);
    else if (type === RECORD.text) {
      if (last) book.put(book.page(last.sheet), last.row, last.column, textOf(record.skip(hasSheets ? 6 : 5)), last.number);
    } else if (type === RECORD.end) return isWhole = true;
    else if (type === RECORD.password) locked();
    else if (type === RECORD.window) {
      const format = record.skip(4).u8() & DEFAULT, width = record.skip(1).u16();
      if (format !== DEFAULT) usual = format;
      if (width) book.page(current).width = book.characters(width);
    } else if (type === RECORD.width || type === RECORD.pageWidth) book.page(current).column(record.u16(), { width: book.characters(record.u8()) });
    else if (type === RECORD.hidden) book.page(current).hide(record);
    else if (hasSheets && type === RECORD.sheet) current = record.u16();
    else if (hasSheets && type === RECORD.name) book.page(current).name = textOf(record);
    else if (hasSheets && type === RECORD.style) styles.set(record.skip(2).u16(), record.skip(15).u8() & DEFAULT);
    else if (hasSheets && type === RECORD.namedStyle) styles.set(record.skip(16).u16(), record.skip(15).u8() & DEFAULT);
    return false;
  });
  return book.build(isWhole);
}
