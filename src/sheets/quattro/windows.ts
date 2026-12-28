// Quattro Pro for Windows, versions 1 to 8 (.wb1, .wb2, .wb3): records like those of Lotus 1-2-3, in which one sheet comes after the
// other and cells have their style by number. From version 7 on they are a stream in a compound file.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { decode } from '../../core/package/encoding.ts';
import { Book, eachRecord, locked, loseFormulas, type OldReadOptions, type Side } from '../lotus/book.ts';
import { double } from '../lotus/numbers.ts';
import { sideOf, untilZero } from '../lotus/text.ts';
import type { Workbook } from '../model.ts';
import { numberOfByte, translated } from './numbers.ts';

const RECORD = {
  end: 0x01, integer: 0x0d, number: 0x0e, label: 0x0f, formula: 0x10, text: 0x33, password: 0x4b,
  sheet: 0xca, sheetEnd: 0xcb, name: 0xcc, style: 0xce, usualWidth: 0xd4, width: 0xd8, ownFormat: 0xe6,
} as const;
const TWIPS = 20;
export const SIDES: Readonly<Record<number, Side>> = { 1: 'left', 2: 'center', 3: 'right', 4: 'fill', 6: 'centerContinuous' };

interface Style { readonly number?: string | undefined; readonly side?: Side }

export function readWindows(data: Uint8Array, options: OldReadOptions): Workbook {
  const book = new Book(options), own = new Map<number, string>(), styles: { readonly format: number; readonly side?: Side }[] = [];
  let sheet = 0, isWhole = false, last: { page: number; row: number; column: number; style: Style } | undefined;
  const { encoding = 'windows-1252' } = options, textOf = (record: Reader): string => decode(untilZero(record.bytes(record.left)), encoding);
  const styleOf = (index: number): Style => {
    const style = styles[(index >> 3) - 1];
    return style ? { number: numberOfByte(style.format, own), side: style.side } : {};
  };

  const readCell = (type: number, record: Reader): void => {
    const column = record.u8(), page = record.u8(), row = record.u16(), style = styleOf(record.u16());
    if (type === RECORD.text) { // of the formula before it
      record.skip(1);
      if (last) book.put(book.page(last.page), last.row, last.column, textOf(record), last.style.number, last.style.side);
    } else if (type === RECORD.label) {
      const side = sideOf(record.u8());
      book.put(book.page(page), row, column, textOf(record), style.number, side ?? style.side);
    } else {
      book.put(book.page(page), row, column, type === RECORD.integer ? record.i16() : double(record.f64()), style.number, style.side);
      last = { page, row, column, style };
      if (type === RECORD.formula) loseFormulas(book);
    }
  };

  eachRecord(data, 0, (given, record) => {
    const type = given & 0x7fff;           // the first bit is about who may leave the record out
    if ((type >= RECORD.integer && type <= RECORD.formula) || type === RECORD.text) readCell(type, record);
    else if (type === RECORD.end) return isWhole = true;
    else if (type === RECORD.password) locked();
    else if (type === RECORD.sheet) sheet = record.u8();
    else if (type === RECORD.name) book.page(sheet).name = textOf(record);
    else if (type === RECORD.style) styles.push(record.left >= 2 ? { format: record.u8(), side: SIDES[record.u8() & 7] } : { format: 0xff });
    else if (type === RECORD.width || type === RECORD.usualWidth) {
      const page = book.page(sheet), column = type === RECORD.width ? record.u16() : -1, width = book.points((record.u16() & 0x7fff) / TWIPS);
      if (column < 0) page.width = width; else page.column(column, width ? { width } : { hidden: true });
    } else if (type === RECORD.ownFormat) {
      const id = record.u16(), format = translated(textOf(record));
      if (format) own.set(id, format);
    }
    return false;
  });
  return book.build(isWhole);
}
