// Values in the data of pivot tables: a record of its own for each, and an element.
import { attribute, type XmlElement } from '../../../core/package/xml.ts';
import type { Reader, Writer } from '../../../core/ole/biff/bytes.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import { errorCode, errorName } from '../../../core/ole/biff/values.ts';
import { readDate, writeDate } from '../../biff/pivots.ts';
import { escape, isYes, unescape } from '../../xlsx/fields.ts';
import { serialText } from '../../xlsx/pivot-names.ts';
import type { Book } from './shapes.ts';

interface Value {
  readonly record: number;
  readonly name: string;
  read(reader: Reader, book: Book): string | undefined;
  write(out: Writer, value: string): unknown;
}
const VALUES: readonly Value[] = [
  { record: RECORD.SxNil, name: 'x:m', read: () => undefined, write() {} },
  { record: RECORD.SXNum, name: 'x:n', read: (reader) => String(reader.f64()), write: (out, value) => out.f64(Number(value) || 0) },
  {
    record: RECORD.SxBool, name: 'x:b',
    read: (reader) => (reader.u16() ? '1' : '0'), write: (out, value) => out.u16(isYes(value) ? 1 : 0),
  },
  { record: RECORD.SxErr, name: 'x:e', read: (reader) => errorName(reader.u16()), write: (out, value) => out.u16(errorCode(value)) },
  {
    record: RECORD.SXString, name: 'x:s',
    read: (reader, { text }) => escape(text.long(reader)), write: (out, value) => writeLong(out, unescape(value)),
  },
  { record: RECORD.SXDtr, name: 'x:d', read: readDate, write: writeDate },
];
export const VALUE_OF: ReadonlyMap<number, Value> = new Map([
  ...VALUES.map((value) => [value.record, value] as const),
  [RECORD.SXInt, { ...VALUES[1]!, record: RECORD.SXInt, read: (reader: Reader) => String(reader.i16()) }],
]);
const BY_NAME: ReadonlyMap<string, Value> = new Map(VALUES.map((value) => [value.name, value]));

export function writeValue(records: RecordWriter, element: XmlElement): void {
  const value = BY_NAME.get(element.name);
  if (value) records.record(value.record, (out) => { value.write(out, attribute(element, 'v') ?? ''); });
}

// What kinds of values a field has.
export class Kinds {
  readonly #found = new Set<string>();
  #count = 0;
  #isWhole = true;
  #isLong = false;
  #hasTimes = false;
  #least = Infinity;
  #most = -Infinity;
  #first = '~';
  #last = '';

  add(name: string, value = ''): void {
    this.#count++;
    this.#found.add(name);
    if (name === 'x:n') {
      const number = Number(value);
      this.#isWhole &&= Number.isInteger(number);
      this.#least = Math.min(this.#least, number);
      this.#most = Math.max(this.#most, number);
    } else if (name === 'x:d') {
      this.#hasTimes ||= !value.endsWith(MIDNIGHT);
      if (value < this.#first) this.#first = value;
      if (value > this.#last) this.#last = value;
    } else if (name === 'x:s') this.#isLong ||= value.length > 255;
  }

  has(name: string): boolean { return this.#found.has(name); }
  get isWhole(): boolean { return this.#isWhole; }
  get isOnlyDates(): boolean { return this.has('x:d') && ![...this.#found].some((name) => name !== 'x:d' && name !== 'x:m'); }
  // The usual one for them. The file does not say how the data looks that they come from.
  get numberFormat(): number { return !this.isOnlyDates ? 0 : !this.#hasTimes ? 14 : this.#last < DAYS ? 21 : 22; }

  // Numbers among them are dates as well to Excel.
  get #dates(): Record<string, string> {
    const [first, last] = this.has('x:n') ? [serialText(this.#least), serialText(this.#most)] : ['~', ''];
    return {
      minDate: first < this.#first ? first : this.#first,
      maxDate: last > this.#last ? last : this.#hasTimes ? this.#last : nextDay(this.#last),
    };
  }

  // As x:sharedItems says it.
  get attributes(): Record<string, string> {
    if (!this.#count) return {};
    const number = this.has('x:n'), date = this.has('x:d'), blank = this.has('x:m');
    const text = ['x:s', 'x:b', 'x:e'].some((name) => this.has(name)), others = number || text;
    const kinds = [number, date, text].filter(Boolean).length;
    return {
      ...(!text && !blank && { containsSemiMixedTypes: '0' }), ...(!others && { containsNonDate: '0' }),
      ...(date && { containsDate: '1' }), ...(!text && { containsString: '0' }), ...(blank && { containsBlank: '1' }),
      ...(kinds > 1 && { containsMixedTypes: '1' }),
      ...(number && !date && {
        containsNumber: '1', ...(this.#isWhole && { containsInteger: '1' }), minValue: String(this.#least),
        maxValue: String(this.#most),
      }),
      ...(date && this.#dates),
      ...(this.#isLong && { longText: '1' }),
    };
  }
}

const MIDNIGHT = 'T00:00:00', DAYS = '1899-12-31'; // before that it is only a time
function nextDay(date: string): string {
  const day = new Date(`${date}Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return Number.isNaN(day.getTime()) ? date : day.toISOString().slice(0, 19);
}
