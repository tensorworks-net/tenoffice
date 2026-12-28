// Lotus 1-2-3 up to version 2 (.wks, .wk1, .wk2), Symphony, and Microsoft Works, which began with their format: one sheet, in records
// that have a number, a length and what they say. Lotus has published what is in them.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { decode } from '../../core/package/encoding.ts';
import { decodeDos } from '../../core/package/dos.ts';
import type { Scalar, Workbook } from '../model.ts';
import { Book, eachRecord, locked, loseFormulas, type OldReadOptions, type Side } from './book.ts';
import { DEFAULT, double, numberOf } from './numbers.ts';
import { decodeLics, labelOf, untilZero } from './text.ts';
import { cellOfWorks, dosNumber, styleOfWorks, WORKS } from './works.ts';

const RECORD = {
  end: 0x01, window: 0x07, width: 0x08, integer: 0x0d, number: 0x0e, label: 0x0f, formula: 0x10, text: 0x33, password: 0x4b, hidden: 0x64,
} as const;
const isCell = (type: number): boolean => type >= RECORD.integer && type <= RECORD.formula;

interface Place { readonly row: number; readonly column: number }
interface Content { readonly value?: Scalar; readonly number?: string; readonly side?: Side }

export function readOld(data: Uint8Array, options: OldReadOptions): Workbook {
  const book = new Book(options), page = book.page(0), ofWindows = data[0] === 0xff, styles: (string | undefined)[] = [];
  const { encoding = ofWindows ? 'windows-1252' : undefined } = options;
  let isWorks = ofWindows, usual: string | undefined;
  const textOf = (bytes: Uint8Array): string => (encoding !== undefined ? decode(bytes, encoding) : isWorks ? decodeDos(bytes, 850) : decodeLics(bytes));
  // A cell is only done when the next one comes: what its formula resulted in may follow, and in Works how it looks.
  let place: Place | undefined, content: Content = {};
  const done = (): void => {
    if (place) book.put(page, place.row, place.column, content.value, content.number, content.side);
    place = undefined;
    content = {};
  };

  const readCell = (type: number, record: Reader): void => {
    const format = record.u8() & DEFAULT, column = record.u16(), row = record.u16();
    done();
    place = { row, column };
    content = { number: format === DEFAULT ? usual : numberOf(format) };
    if (type === RECORD.label) content = { ...content, ...labelled(textOf(untilZero(record.bytes(record.left)))) };
    else content = { ...content, value: type === RECORD.integer ? record.i16() : double(record.f64()) };
    if (type === RECORD.formula) loseFormulas(book);
  };

  let isWhole = false;
  eachRecord(data, 0, (type, record) => {
    if (type === RECORD.end) return isWhole = true;
    if (type === RECORD.password && record.left === 4) locked();
    if (type >= WORKS.first && type < WORKS.end) isWorks = true;
    if (ofWindows && (isCell(type) || type === WORKS.short || type === RECORD.text)) {
      const cell = cellOfWorks(type, record, textOf, styles);
      if (type === RECORD.formula) loseFormulas(book);
      if (type !== RECORD.text) done();
      place = cell;
      content = { ...content, ...cell };
    } else if (isCell(type)) readCell(type, record);
    else if (type === RECORD.text) { // of the formula before it, without a sign for its side
      record.skip(5);
      content = { ...content, value: textOf(untilZero(record.bytes(record.left))) };
    } else if (type === RECORD.window) {
      const format = record.skip(4).u8() & DEFAULT;
      usual = format === DEFAULT ? undefined : numberOf(format);
      page.width = book.characters(record.skip(1).u16());
    } else if (type === RECORD.width) page.column(record.u16(), { width: book.characters(record.u8()) });
    else if (type === RECORD.hidden) page.hide(record);
    else if (type === WORKS.look && place) content = { ...content, number: dosNumber(record.u8(), record.u8()) ?? content.number };
    else if (type === WORKS.style) styles.push(styleOfWorks(record));
    return false;
  });
  done();
  return book.build(isWhole);
}

const labelled = (text: string): Content => {
  const { text: value, side } = labelOf(text);
  return { value, ...(side && { side }) };
};
