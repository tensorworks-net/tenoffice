// What cells hold (§19.383 office:value-type): numbers, dates, durations, booleans and errors ↔ ours, where dates are days
// since the end of 1899. Days are counted as LibreOffice does, without Excel's 29 February 1900, for formulas go by the
// numbers.
import { entryOf } from '../../core/entries.ts';
import { duration, number, round, toDuration, type Attributes } from '../../core/odf/values.ts';
import type { ErrorCode, Scalar } from '../model.ts';

const MS = 86_400_000, EPOCH = 25_569, EPOCH_1904 = 24_107; // days from the epoch to 1970

const DATE = /^\s*(-?\d{1,6})-(\d\d?)-(\d\d?)(?:[T ](\d\d?):(\d\d)(?::(\d\d(?:[.,]\d+)?))?)?/;

// '2024-02-29T18:00:00' as a serial number
export function dateNumber(text: string | undefined, date1904 = false): number | undefined {
  const match = DATE.exec(text ?? '');
  if (!match) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part?.replace(',', '.') ?? 0)) as [number, number, number, number, number, number];
  // OpenDocument dates go straight from -0001 to 0001. JavaScript's year 0 is 1 BC.
  if (!year) return 0;
  const days = new Date(0).setUTCFullYear(year < 0 ? year + 1 : year, month - 1, day) / MS + (date1904 ? EPOCH_1904 : EPOCH);
  return Number.isFinite(days) ? days + (hour * 3600 + minute * 60 + second) / 86_400 : undefined;
}

export function dateText(value: number, date1904 = false): string | undefined {
  let days = Math.floor(value), seconds = round((value - days) * 86_400, 6);
  if (seconds >= 86_400) [days, seconds] = [days + 1, 0];
  const date = new Date((days - (date1904 ? EPOCH_1904 : EPOCH)) * MS);
  if (Number.isNaN(date.getTime())) return undefined;
  const astronomical = date.getUTCFullYear(), year = astronomical <= 0 ? astronomical - 1 : astronomical;
  const two = (part: number): string => String(part).padStart(2, '0');
  const shown = `${year < 0 ? '-' : ''}${String(Math.abs(year)).padStart(4, '0')}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
  if (!seconds) return shown;
  const rest = round(seconds % 60, 6);
  return `${shown}T${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${rest < 10 ? '0' : ''}${rest}`;
}

export const timeNumber = (text: string | undefined): number | undefined => { const seconds = duration(text); return seconds === undefined ? undefined : seconds / 86_400; };
export const timeText = (value: number): string => toDuration(value * 86_400);

// ---- errors ----

// Numbers of LibreOffice's errors that Excel has no word for, as what comes nearest.
const NUMBERS: Readonly<Record<string, ErrorCode>> = {
  502: '#VALUE!', 503: '#NUM!', 504: '#REF!', 508: '#VALUE!', 511: '#VALUE!', 519: '#VALUE!', 522: '#REF!', 523: '#NUM!', 524: '#REF!', 525: '#NAME?', 532: '#DIV/0!', 540: '#BLOCKED!', 32767: '#N/A',
};
const ERROR = /^(?:#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!)|Err:(\d+))$/;

export function errorOf(text: string): { readonly error: ErrorCode } | undefined {
  const match = ERROR.exec(text.trim());
  return match ? { error: match[1] === undefined ? match[0] as ErrorCode : entryOf(NUMBERS, match[1]) ?? '#VALUE!' } : undefined;
}

// ---- cells ----

// The kinds of values, which give a cell without a format of its own one that shows them.
export type ValueKind = 'date' | 'time' | 'percentage' | 'currency' | undefined;

// The value that attributes state, or undefined for a text, which stands in the cell.
export function readValue(attributes: Attributes, text: () => string, date1904: boolean): { readonly value: Scalar; readonly kind?: ValueKind } | undefined {
  const type = attributes['office:value-type'], said = attributes['calcext:value-type'];
  if (said === 'error') return { value: errorOf(text()) ?? { error: '#VALUE!' } };
  switch (type) {
    case 'float': case 'percentage': case 'currency': {
      const value = number(attributes['office:value']), kind = type === 'float' ? undefined : type;
      // Older versions wrote errors as 0
      const error = value === 0 || value === undefined ? attributes['table:formula'] && errorOf(text()) : undefined;
      if (error) return { value: error };
      return value === undefined ? undefined : { value: value || 0, kind }; // -0 is no other number
    }
    case 'date': {
      const value = dateNumber(attributes['office:date-value'], date1904);
      return value === undefined ? undefined : { value, kind: 'date' };
    }
    case 'time': {
      const value = timeNumber(attributes['office:time-value']);
      return value === undefined ? undefined : { value, kind: 'time' };
    }
    // Calc sometimes stores numbers such as 10 here. Excel reads any present
    // value except 0 or false (in any case) as TRUE.
    case 'boolean': return { value: !/^(?:false|0)$/i.test(attributes['office:boolean-value'] ?? '0') };
    default: return undefined;
  }
}
