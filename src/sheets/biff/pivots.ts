// What the records of pivot tables have in common in xls and xlsb: the numbers of words, dates, and bits.
import { entryOf } from '../../core/entries.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import { isYes } from '../xlsx/fields.ts';
import type { BitField, FieldOf, Source } from './fields.ts';

// What Excel 2010 added to pivot tables is in this extension.
export const VIEW_14 = '{962EF5D1-5CA2-4c93-8EF4-DBF5C05439D2}';

export const FUNCTIONS = ['sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdDev', 'stdDevp', 'var', 'varp'];
export const ITEMS = [
  'data', 'default', 'sum', 'countA', 'avg', 'max', 'min', 'product', 'count', 'stdDev', 'stdDevP', 'var', 'varP', 'grand',
  'blank',
];
export const SUBTOTALS = ['sum', 'countA', 'avg', 'max', 'min', 'product', 'count', 'stdDev', 'stdDevP', 'var', 'varP'].map((name) =>
  `${name}Subtotal`);
export const AXES = [undefined, 'axisRow', 'axisCol', undefined, 'axisPage', undefined, undefined, undefined, 'axisValues'];
export const GROUPS = ['range', 'seconds', 'minutes', 'hours', 'days', 'months', 'quarters', 'years'];

// 1 is no, and so is no attribute
export const opposite = (name: string): readonly [1, string, readonly string[], string] => [1, name, ['1', '0'], '0'];
// A field has subtotals of the usual kind or of the kinds it names. Files say that they are not of the usual kind then,
// which in SpreadsheetML goes without saying.
const hasOwn = ({ element: { attributes } }: Source): boolean => SUBTOTALS.some((name) => isYes(entryOf(attributes, name)));
export const USUAL_SUBTOTAL: BitField = {
  bits: 1,
  read(value, { element }) { if (!value) element.attributes['defaultSubtotal'] = '0'; },
  write: (from) => (isYes(from.element.attributes['defaultSubtotal'] ?? (hasOwn(from) ? '0' : '1')) ? 1 : 0),
};
export const ownSubtotals: FieldOf<unknown> = {
  read(_, to) { if (hasOwn(to)) delete to.element.attributes['defaultSubtotal']; }, write() {},
};
export const HAS_SUBTOTAL: BitField = {  // whether it is for cells that are no subtotals
  bits: 1, read() {},
  write: ({ element: { attributes } }) => (['defaultSubtotal', ...SUBTOTALS].some((name) => isYes(entryOf(attributes, name))) ? 0 : 1),
};

// ---- dates ----

const two = (value: number): string => String(value).padStart(2, '0');
const dateText = (year: number, month: number, day: number, hour: number, minute: number, second: number): string =>
  `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}`;

// Up to February 1900 the days are those that Excel shows, with a January 0 and a February 29: SpreadsheetML has them one
// day earlier, so that they are as far from later ones as their numbers say.
const DAY = 86_400_000, START = Date.UTC(1899, 11, 30);
export function readDate(reader: Reader): string {
  const year = reader.u16(), month = reader.u16(), day = reader.u8();
  const time = [reader.u8(), reader.u8(), reader.u8()] as const;
  if (year !== 1900 || month > 2) return dateText(year, month, day, ...time);
  const date = new Date(Date.UTC(year, month - 1, day - 1));
  return dateText(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), ...time);
}
export function writeDate(out: Writer, value: string): Writer {
  const [year = 1900, month = 1, day = 1, hour = 0, minute = 0, second = 0] = value.split(/\D+/).map(Number);
  const number = (Date.UTC(year, month - 1, day) - START) / DAY; // of days
  if (number < 0 || number > 60) out.u16(year).u16(month).u8(day);
  else out.u16(1900).u16(number > 31 ? 2 : 1).u8(number > 31 ? number - 31 : number);
  return out.u8(hour).u8(minute).u8(second);
}
