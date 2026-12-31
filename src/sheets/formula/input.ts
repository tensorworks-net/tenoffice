// Numbers as people write them: '1,234.50', '-$5', '12%', '1 1/2', '3/14/2024 1:30 PM'. Used where a formula computes with
// text, by VALUE and DATEVALUE, and for what is typed into a cell. The language is American English.
import { daysInMonth, offsetOf, toSerial } from './dates.ts';
import { shiftDecimal } from './shown.ts';

export interface NumberInput {
  readonly value: number;
  readonly format?: string;                // the number format that what was typed suggests
}

export const isDateFormat = (format: string | undefined): boolean => format !== undefined && /^\[?[mdh]/.test(format);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthNumber = (name: string): number | undefined => {
  const lower = name.toLowerCase();
  const index = lower.length < 3 ? -1 : MONTHS.findIndex((month) => month === lower || month.slice(0, 3) === lower || (lower === 'sept' && month === 'september'));
  return index < 0 ? undefined : index + 1;
};

// One digit or two are a year from 1930 to 2029.
export const fullYear = (text: string): number => (text.length > 2 ? Number(text) : Number(text) + (Number(text) < 30 ? 2000 : 1900));

// A number as it is typed or stands in a formula: Excel takes the first 15 digits of it, and has zeros for the others.
export function numberOf(text: string): number {
  if (text.length <= 15) return Number(text);
  const [, digits = '', rest = ''] = /^([^e]*)(.*)$/i.exec(text)!;
  let left = 15, hasBegun = false;
  return Number(digits.replace(/\d/g, (digit) => {
    hasBegun ||= digit !== '0';
    return hasBegun && left-- <= 0 ? '0' : digit;
  }) + rest);
}

export function readNumber(text: string, date1904 = false, calc = false): NumberInput | undefined {
  const trimmed = text.replace(/^[ \u3000]+|(?<![ \u3000])[ \u3000]+$/g, '');
  if (trimmed === '') return undefined;
  const plain = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed);
  if (plain) {
    const value = numberOf(trimmed);
    return Number.isFinite(value) ? (/e/i.test(trimmed) ? { value, format: '0.00E+00' } : { value }) : undefined;
  }
  if (!/\d/.test(trimmed)) return undefined;
  const formatted = readFormatted(trimmed) ?? readFraction(trimmed);
  if (formatted) return formatted;
  const date = calc ? spacedTime(trimmed).replace(/^(\d{4}-\d\d?-\d\d?)T(?=\d)/i, '$1 ') : trimmed;
  return readDateTime(date.replace(/(?:(?<! ) +)?([-/:]) */g, '$1'), date1904, calc);
}

const FORMATTED = /^(?<sign>[+-]?)\s*(?:(?<open>\()\s*)?(?:(?<currency>[$€£¥])\s*)?(?:(?<inner>[+-])\s*)?(?!\s)(?<number>(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:e[+-]?\d+)?)\s*(?:(?<after>[€])\s*)?(?:(?<percent>%)\s*)?(?<close>\))?$/i;

function readFormatted(text: string): NumberInput | undefined {
  const parts = (text.startsWith('%') ? `${text.slice(1)}%` : text).match(FORMATTED)?.groups;
  if (!parts || !/\d/.test(parts.number!) || (parts.open === undefined) !== (parts.close === undefined)) return undefined;
  if ((parts.sign && parts.inner) || (parts.open && (parts.sign || parts.inner)) || (parts.currency && parts.after)) return undefined;
  let value = numberOf(parts.number!.replaceAll(',', ''));
  if (!Number.isFinite(value)) return undefined;
  if (parts.percent) value = shiftDecimal(Number(value.toPrecision(15)), -2);
  if (parts.sign === '-' || parts.inner === '-' || parts.open) value = -value;
  const decimals = parts.number!.includes('.');
  const currency = parts.currency ?? parts.after;
  const format = parts.percent ? (decimals ? '0.00%' : '0%')
    : currency ? `${currency === '$' ? '$' : `"${currency}"`}#,##0${decimals ? '.00' : ''}_);[Red](${currency === '$' ? '$' : `"${currency}"`}#,##0${decimals ? '.00' : ''})`
      : parts.number!.includes(',') ? `#,##0${decimals ? '.00' : ''}` : undefined;
  return format ? { value, format } : { value };
}

function readFraction(text: string): NumberInput | undefined {
  const parts = text.match(/^([+-]?)(\d+) +(\d{1,5})\/(\d{1,5})$/);
  if (!parts || Number(parts[4]) === 0) return undefined;
  const value = Number(parts[2]) + Number(parts[3]) / Number(parts[4]);
  if (!Number.isFinite(value)) return undefined;
  return { value: parts[1] === '-' ? -value : value, format: parts[4]!.length > 1 ? '# ??/??' : '# ?/?' };
}

// Calc also accepts the meridiem directly after the hour, minute or second, for example 4PM.
export const spacedTime = (text: string): string =>
  text.replace(/^([ \u3000]*\d{1,2}(?::\d{1,2}(?::\d{1,2}(?:\.\d+)?)?)?)([ap]m)([ \u3000]*)$/i, '$1 $2$3');

const TIME = /(?:^|\s)(\d{1,4})(?::(\d{1,4}))?(?::(\d{1,4})(?:\.(\d*))?)?(?: +([ap]m?))?$/i;

function readDateTime(text: string, date1904: boolean, calc: boolean): NumberInput | undefined {
  const time = text.match(TIME);
  if (time && (time[2] !== undefined || time[5])) {
    const fraction = readTime(time);
    if (fraction === undefined) return undefined;
    const format = time[5] ? (time[3] ? 'h:mm:ss AM/PM' : 'h:mm AM/PM') : time[3] ? 'h:mm:ss' : 'h:mm';
    const rest = text.slice(0, time.index).trim();
    if (rest === '') return { value: fraction, format: fraction >= 1 ? '[h]:mm:ss' : format };
    const date = readDate(rest, date1904, calc);
    return date ? { value: date.value + fraction, format: 'm/d/yyyy h:mm' } : undefined;
  }
  return readDate(text, date1904, calc);
}

function readTime([, hours, minutes = '0', seconds = '0', fraction = '', half]: RegExpMatchArray): number | undefined {
  let hour = Number(hours);
  // Excel allows one elapsed field (e.g. 0:240 or 1:02:90), except on a 12-hour clock.
  if ([hours!, minutes, seconds].some((part) => part.length > 2 && Number(part) < 100)) return undefined;
  const elapsed = Number(hour >= 24) + Number(Number(minutes) >= 60) + Number(Number(seconds) >= 60);
  if (elapsed > (half ? 0 : 1)) return undefined;
  if (half) {
    if (hour > 12) return undefined;
    hour = (hour % 12) + (/^p/i.test(half) ? 12 : 0);
  }
  return (hour * 3600 + Number(minutes) * 60 + Number(`${seconds}.${fraction || 0}`)) / 86_400;
}

type DateReader = (parts: RegExpMatchArray) => readonly [year: number, month: number | undefined, day: number, format: string];
const thisYear = (): number => new Date().getFullYear();

const DATES: readonly (readonly [RegExp, DateReader])[] = [
  [/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/, (p) => [Number(p[1]), Number(p[2]), Number(p[3]), 'm/d/yyyy']],
  [/^(\d{1,2})[-/](\d{1,2})[-/](\d{4}|\d{1,2})$/, (p) => [fullYear(p[3]!), Number(p[1]), Number(p[2]), 'm/d/yyyy']],
  // 'month/day' of this year or, where that is no day, 'month/year'
  [/^(\d{1,2})[-/](\d{1,2})$/, (p) => (Number(p[2]) <= daysInMonth(thisYear(), Number(p[1])) ? [thisYear(), Number(p[1]), Number(p[2]), 'd-mmm'] : [fullYear(p[2]!), Number(p[1]), 1, 'mmm-yy'])],
  [/^(\d{1,2})[-/](\d{4})$/, (p) => [Number(p[2]), Number(p[1]), 1, 'mmm-yy']],
  [/^(\d{1,2})(?:[-/ ]|, ?)?([a-z]{3,9})\.?(?:(?:[-/ ]|, ?)(\d{4}|\d{1,2}))?$/i, (p) => [p[3] ? fullYear(p[3]) : thisYear(), monthNumber(p[2]!), Number(p[1]), p[3] ? 'd-mmm-yy' : 'd-mmm']],
  // With month and day together, Excel needs a comma and a space before the year.
  [/^([a-z]{3,9})(\d{1,2}), +(\d{4}|\d{1,2})$/i, (p) => [fullYear(p[3]!), monthNumber(p[1]!), Number(p[2]), 'd-mmm-yy']],
  [/^([a-z]{3,9})\.?[-/ ](\d{1,2})(?:, ?| )(\d{4})$/i, (p) => [Number(p[3]), monthNumber(p[1]!), Number(p[2]), 'd-mmm-yy']],
  [/^([a-z]{3,9})\.?(?:[-/ ]|, ?)(\d{4})$/i, (p) => [Number(p[2]), monthNumber(p[1]!), 1, 'mmm-yy']],
  [/^([a-z]{3,9})\.?[-/ ]?(\d{1,2})$/i, (p) => (p[2] !== '00' && Number(p[2]) <= daysInMonth(thisYear(), monthNumber(p[1]!) ?? 1) ? [thisYear(), monthNumber(p[1]!), Number(p[2]), 'd-mmm'] : [fullYear(p[2]!), monthNumber(p[1]!), 1, 'mmm-yy'])],
  [/^(\d{4})[-/ ]([a-z]{3,9})[-/ ](\d{1,2})$/i, (p) => [Number(p[1]), monthNumber(p[2]!), Number(p[3]), 'd-mmm-yy']],
];

function readDate(text: string, date1904: boolean, calc: boolean): NumberInput | undefined {
  const withoutWeekday = text.replace(/^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,? +/i, '');
  for (const [pattern, read] of DATES) {
    const parts = withoutWeekday.match(pattern);
    if (!parts) continue;
    const [year, month, day, format] = read(parts);
    if (month === undefined || month < 1 || month > 12 || day < 1 || year < (calc ? 1 : date1904 ? 1904 : 1900) || year > 9999) return undefined;
    // Calc reads dates through October 4, 1582 on the Julian calendar. The next
    // day was October 15, the first date available to the Gregorian DATE function.
    if (calc && year === 1582 && month === 10 && day >= 5 && day <= 14) return undefined;
    const julian = calc && (year < 1582 || (year === 1582 && (month < 10 || (month === 10 && day <= 4))));
    const extraDay = julian ? year % 4 === 0 : !calc && year === 1900;
    if (day > daysInMonth(year, month) && !(extraDay && month === 2 && day === 29)) return undefined;
    const y = month < 3 ? year - 1 : year;
    const shift = julian ? Math.floor(y / 100) - Math.floor(y / 400) - 2 : 0;
    const value = calc ? toSerial(year, month, day, true) + offsetOf(true) - offsetOf(date1904) + shift : toSerial(year, month, day, date1904);
    return { value, format };
  }
  return undefined;
}
