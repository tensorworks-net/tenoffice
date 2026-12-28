// Lotus 1-2-3 from version 3 on (.wk3, .wk4, .123): several sheets, numbers in five forms, and text in Lotus' own encoding. How
// cells look may come before them or after them, so the file is gone through twice. From 97 on (.123) looks are no longer kept by
// cell but by area, in records of their own.
import { DocumentError } from '../../core/error.ts';
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { decode } from '../../core/package/encoding.ts';
import type { Scalar, Workbook } from '../model.ts';
import { Areas } from './areas.ts';
import { Book, eachRecord, locked, loseFormulas, NOT_AVAILABLE, WRONG, type OldReadOptions } from './book.ts';
import { DEFAULT, double, extended, numberOf, packed, small } from './numbers.ts';
import { decodeLmbcs, labelOf, untilZero } from './text.ts';

const RECORD = {
  start: 0x00, end: 0x01, password: 0x02, width: 0x06, widths: 0x07, hidden: 0x08, looks: 0x13, wrong: 0x14, missing: 0x15, label: 0x16,
  extended: 0x17, small: 0x18, formula: 0x19, text: 0x1a, more: 0x1b, packed: 0x25, comment: 0x26, double: 0x27, shortFormula: 0x28,
  hiddenSheets: 0x22, name: 0x23,
} as const;
const SHEET_NAME = 14_000;                 // the kind of `more` that names a sheet
const VERSION_97 = 0x1003;
const isMain = (version: number): boolean => version >= 0x1000 && version <= 0x1005;

export function readNew(data: Uint8Array, options: OldReadOptions): Workbook {
  const book = new Book(options), looks = new Looks(), areas = new Areas(book);
  let group = 1, start = -1, version = 0, isWhole = false;
  const { encoding } = options, textOf = (record: Reader): string => {
    const bytes = untilZero(record.bytes(record.left));
    return (encoding === undefined ? decodeLmbcs(bytes, group) : decode(bytes, encoding)).replace(/\r\n?/g, '\n');
  };

  // First what is around the cells. A file of looks (.fm3) may come before or after the spreadsheet, or be in it.
  eachRecord(data, 0, (type, record, at) => {
    if (type === RECORD.start && record.left >= 17) {
      const kind = record.u16();
      if (start < 0 && isMain(kind)) {
        start = at;
        version = kind;
        // The last sheet. Before 97 a sheet has records of its own even if it is empty, and other programs count wrong here
        const last = record.skip(8).u8();
        if (kind >= VERSION_97) book.page(last);
        group = record.skip(5).u8() || 1;
      }
    } else if (start < 0) return false;
    else if (type === RECORD.end) return isWhole = true;
    else if (type === RECORD.password && record.left === 16) locked();
    else if (type === RECORD.width) book.page(record.u8()).width = book.characters(record.skip(3).u8());
    else if (type === RECORD.widths || type === RECORD.hidden) {
      const page = book.page(record.u8());
      for (record.skip(3); record.left > 0;) page.column(record.u8(), type === RECORD.hidden ? { hidden: true } : { width: book.characters(record.u8()) });
    } else if (type === RECORD.looks) looks.read(record);
    else if (type === RECORD.hiddenSheets) while (record.left > 0) book.page(record.u8()).isHidden = true;
    else if (type === RECORD.name && record.u16() === SHEET_NAME) {
      const page = book.page(record.u8());
      page.name = textOf(record.skip(1));
    } else if (type === RECORD.more && record.u16() === SHEET_NAME) {
      const page = book.page(record.u16());
      page.name = textOf(record);
    } else areas.read(type, record, version, textOf);
    return false;
  });
  if (start < 0) throw new DocumentError('damaged', 'This is not a spreadsheet of Lotus 1-2-3');
  areas.done();

  eachRecord(data, start, (type, record) => {
    if (type === RECORD.end) return true;
    if (type < RECORD.wrong || type > RECORD.shortFormula || (type > RECORD.text && type < RECORD.packed)) return false;
    const row = record.u16(), sheet = record.u8(), column = record.u8(), page = book.page(sheet);
    if (type === RECORD.comment) {
      page.comment(row, column, textOf(record));
      return false;
    }
    const label = type === RECORD.label ? labelOf(textOf(record)) : undefined, value = label?.text ?? valueOf(type, record, textOf);
    if (type === RECORD.formula || type === RECORD.shortFormula) loseFormulas(book);
    book.put(page, row, column, value, looks.at(sheet, row, column) ?? areas.numberAt(sheet, row, column), label?.side);
    return false;
  });
  return book.build(isWhole);
}

function valueOf(type: number, record: Reader, textOf: (record: Reader) => string): Scalar | undefined {
  switch (type) {
    case RECORD.wrong: return WRONG;
    case RECORD.missing: return NOT_AVAILABLE;
    case RECORD.extended: case RECORD.formula: return extended(record);
    case RECORD.small: return small(record.u16());
    case RECORD.packed: return packed(record.u32());
    case RECORD.double: case RECORD.shortFormula: return double(record.f64());
    case RECORD.text: return textOf(record); // of the formula before it
    default: return undefined;
  }
}

// ---- how the cells of a row look, up to version 5 ----

const ROW = 0, SHEET = 1, SAME = 2;

class Looks {
  readonly #rows = new Map<number, Uint8Array>();
  readonly #sheets = new Map<number, number>();
  #last = { key: -1, formats: [] as number[] };

  read(record: Reader): void {
    const sheet = record.u8(), kind = record.u8(), row = record.u16();
    if (kind === SHEET) this.#sheets.set(sheet, record.u8() & DEFAULT);
    if (kind === ROW) this.#rows.set(sheet * 0x10000 + row, record.bytes(record.left));
    if (kind !== SAME) return;
    const same = this.#rows.get(record.u8() * 0x10000 + record.skip(1).u16());
    if (same) this.#rows.set(sheet * 0x10000 + row, same);
  }

  at(sheet: number, row: number, column: number): string | undefined {
    const key = sheet * 0x10000 + row;
    if (this.#last.key !== key) this.#last = { key, formats: formatsIn(this.#rows.get(key)) };
    const format = this.#last.formats[column] ?? DEFAULT;
    return numberOf(format === DEFAULT ? this.#sheets.get(sheet) ?? DEFAULT : format);
  }
}

// Four bytes from the first column on, of which only the first is about numbers, and how many more columns are the same.
function formatsIn(row: Uint8Array = new Uint8Array()): number[] {
  const formats: number[] = [];
  for (let at = 0; at + 4 <= row.length && formats.length < 256; at += 4) {
    const format = row[at]! & DEFAULT, more = row[at + 3]! & 0x80 ? row[at++ + 4] ?? 0 : 0;
    for (let i = 0; i <= more; i++) formats.push(format);
  }
  return formats;
}
