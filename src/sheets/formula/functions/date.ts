// Dates and times.
import type { CellError } from '../../model.ts';
import { calcDate, calcTimeOf, type DateParts, daysInMonth, fromSerial, isLeap, LAST_DATE, now, offsetOf, timeOf, toSerial, weekday } from '../dates.ts';
import { isDateFormat, readNumber } from '../input.ts';
import { any, type At, dereference, eachValue, type Functions, fnAt, floored, integer, logical, number, omittable, optional, type Param, present, raw, scalar, text, toolPak } from '../signature.ts';
import { toNumber } from '../coerce.ts';
import { isError, Matrix, NA, NUM, Reference, type Result, VALUE, type Value } from '../values.ts';
import { days360, isBasis, yearFraction } from './daycount.ts';

const isDate = (serial: number, date1904: boolean): boolean => serial >= 0 && serial < LAST_DATE + 1 - offsetOf(date1904);
const isDay = (serial: number, date1904: boolean): boolean => serial >= 0 && dayOf(serial) <= LAST_DATE - offsetOf(date1904);

const SHORT = 32_767;                      // the largest number of months, days, hours or minutes

// To the day that a moment right before midnight is shown as.
const dayOf = (serial: number): number => Math.floor(serial + 0.5 / 86_400);

// DATE allows each part to fall a little short of an integer. Excel's tolerance halves below zero.
const datePart = (value: number): number => Math.floor(value + (value < 0 ? 2 ** -23 : 2 ** -22));
function date(year: number, month: number, day: number, date1904: boolean): number | CellError {
  const full = year < 0 ? NaN : year < 1900 ? year + 1900 : year;
  if (!(full <= 9999) || Math.abs(month) >= SHORT) return NUM;
  // Excel checks the month before adding the day, even if the latter would bring it back into range.
  const first = full + Math.floor((month - 1) / 12);
  if (first < (date1904 ? 1904 : 1900) || first > 9999) return NUM;
  const serial = toSerial(full, month, Math.max(-SHORT, Math.min(SHORT, day)), date1904);
  return isDate(serial, date1904) ? serial : NUM;
}

// The same day some months later, or the last there is.
function addMonths(serial: number, months: number, date1904: boolean, end = false): number | CellError {
  if (!isDate(serial, date1904)) return NUM;
  const { year, month, day } = fromSerial(serial, date1904);
  const index = year * 12 + month - 1 + months;
  const toYear = Math.floor(index / 12), toMonth = index - toYear * 12 + 1;
  // These two functions can return a date before 1904, but no month before January 1900.
  if (toYear < 1900 || toYear > 9999) return NUM;
  const last = daysInMonth(toYear, toMonth);
  return toSerial(toYear, toMonth, end ? last : Math.min(day, last)) - offsetOf(date1904);
}

function dateNumber({ book }: At, value: Value): number | CellError {
  return typeof value === 'string' && book.workbook.dialect === 'opendocument'
    ? readNumber(value, book.date1904, true)?.value ?? VALUE : toNumber(value, book.date1904);
}

const part = (what: 'year' | 'month' | 'day') => fnAt([scalar], (at, value) => {
  const serial = dateNumber(at, value), { date1904, workbook } = at.book;
  if (isError(serial)) return serial;
  if (workbook.dialect !== 'opendocument') return isDate(serial, date1904) ? fromSerial(serial, date1904)[what] : NUM;
  // Calc has neither a fictitious leap day nor a year zero. Floor before shifting the epoch to preserve a negative fraction.
  const days = Math.floor(serial) + offsetOf(date1904) - offsetOf(true);
  const date = fromSerial(days, true);
  if (!Number.isFinite(date.year)) return VALUE;
  return what === 'year' && date.year <= 0 ? date.year - 1 : date[what];
});
const time = (what: 'hour' | 'minute' | 'second') => fnAt([scalar], (at, value) => {
  const serial = dateNumber(at, value);
  if (isError(serial)) return serial;
  if (at.book.workbook.dialect !== 'opendocument') return isDay(serial, at.book.date1904) ? timeOf(serial)[what] : NUM;
  return calcTimeOf(serial)[what];
});

function isoWeek(serial: number, date1904: boolean): number {
  const day = Math.floor(serial);
  const thursday = day - ((weekday(day, date1904) + 6) % 7) + 3;
  const { year } = fromSerial(thursday, date1904);
  return Math.floor((thursday - toSerial(year, 1, 1, date1904)) / 7) + 1;
}

// The day a week starts on, 0 for Sunday, by the number that WEEKNUM and WEEKDAY have for it.
const WEEK_STARTS: Readonly<Record<number, number>> = { 1: 0, 2: 1, 11: 1, 12: 2, 13: 3, 14: 4, 15: 5, 16: 6, 17: 0 };
function weekNumber(serial: number, type: number, date1904: boolean): number | CellError {
  if (!isDate(serial, date1904)) return NUM;
  if (type === 21) return isoWeek(serial, date1904);
  const start = WEEK_STARTS[type];
  if (start === undefined) return NUM;
  const first = toSerial(fromSerial(serial, date1904).year, 1, 1, date1904);
  return Math.floor((Math.floor(serial) - first + ((weekday(first, date1904) - start + 7) % 7)) / 7) + 1;
}

// ---- working days ----

// Which days of the week are free, from Monday.
const ENDS: Readonly<Record<number, string>> = {
  1: '0000011', 2: '1000001', 3: '1100000', 4: '0110000', 5: '0011000', 6: '0001100', 7: '0000110',
  11: '0000001', 12: '1000000', 13: '0100000', 14: '0010000', 15: '0001000', 16: '0000100', 17: '0000010',
};
function weekend(value: Value): boolean[] | CellError {
  if (isError(value)) return value;
  const days = typeof value === 'string' && /^[01]{7}$/.test(value) ? value : typeof value === 'number' || typeof value === 'boolean' ? ENDS[Math.trunc(Number(value))] : undefined;
  return days === undefined ? (typeof value === 'string' ? VALUE : NUM) : [...days].map((day) => day === '1');
}
function holidays(result: Result, at: At): Set<number> | CellError {
  const days = new Set<number>();
  let failure: CellError | undefined;
  if (result !== undefined) {
    eachValue(result, at, (value) => {
      if (value === null) return;
      const day = typeof value === 'boolean' || value === '' ? VALUE : toNumber(value, at.book.date1904);
      if (typeof day !== 'number') failure ??= day;
      else if (!isDate(day, at.book.date1904)) failure ??= NUM;
      else days.add(Math.floor(day));
    });
  }
  return failure ?? days;
}

function workdaysBetween(at: At, from: number | CellError, to: number | CellError, free: Value, off: Result): number | CellError {
  const ends = weekend(free);
  if (isError(ends)) return ends;
  if (isError(from)) return from;
  if (isError(to)) return to;
  const days = holidays(off, at);
  if (isError(days)) return days;
  const start = Math.floor(Math.min(from, to)), end = Math.floor(Math.max(from, to));
  if (start < 0 || !isDate(end, at.book.date1904)) return NUM;
  const isFree = (day: number): boolean => ends[(weekday(day, at.book.date1904) + 6) % 7]!;
  const weeks = Math.floor((end - start + 1) / 7);
  let count = weeks * ends.filter((free) => !free).length;
  for (let day = start + weeks * 7; day <= end; day++) if (!isFree(day)) count++;
  // Excel tests a holiday given by itself against Saturday and Sunday even in NETWORKDAYS.INTL.
  const weekendOfHoliday = off instanceof Matrix || off instanceof Reference ? isFree
    : (day: number) => [0, 6].includes(weekday(day, at.book.date1904));
  for (const day of days) if (day >= start && day <= end && !weekendOfHoliday(day)) count--;
  return Math.floor(from) <= Math.floor(to) ? count : -count;
}

function workdayAfter(at: At, from: number, count: number, free: Value, off: Result): number | CellError {
  if (!isDate(from, at.book.date1904)) return NUM;
  // Excel checks the result of WORKDAY against the end of 9999 with the 1904 offset applied twice.
  const last = LAST_DATE - 2 * offsetOf(at.book.date1904);
  if (count === 0) return Math.floor(from) <= last ? Math.floor(from) : NUM;
  if (Math.floor(from) + count < 0 || Math.floor(from) + count > last) return NUM;
  const ends = weekend(free), days = holidays(off, at);
  if (isError(ends)) return ends;
  if (isError(days)) return days;
  if (ends.every(Boolean)) return VALUE;
  const step = Math.sign(count), start = Math.floor(from), isFree = (day: number): boolean => ends[(weekday(day, at.book.date1904) + 6) % 7]!;
  const isThere = (day: number): boolean => isDate(day, at.book.date1904);
  const next = (day: number): number => { do day += step; while (isThere(day) && isFree(day)); return day; };
  // Whole weeks at once, then days, and one more for each holiday on the way.
  const each = ends.filter((one) => !one).length, weeks = Math.ceil(Math.abs(count) / each) - 1;
  let day = start + step * weeks * 7;
  for (let left = Math.abs(count) - weeks * each; left > 0 && isThere(day); left--) day = next(day);
  for (const holiday of [...days].filter((one) => (one - start) * step > 0 && !isFree(one)).sort((a, b) => (a - b) * step)) {
    if (!isThere(day) || (day - holiday) * step < 0) break;
    day = next(day);
  }
  return day >= 0 && day <= last ? day : NUM;
}

// ---- differences ----

function dateDifference(from: number, to: number, unit: string, date1904: boolean): number | CellError {
  if (Math.floor(from) > Math.floor(to) || from < 0 || !isDate(to, date1904)) return NUM;
  const a = fromSerial(from, date1904), b = fromSerial(to, date1904);
  const months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day ? 1 : 0);
  const mode = unit.toUpperCase();
  switch (mode) {
    case 'D': return Math.floor(to) - Math.floor(from);
    case 'M': return months;
    case 'Y': return Math.floor(months / 12);
    case 'YM': return months % 12;
    case 'MD':
    case 'YD': {
      // Excel borrows days from the month before the end date. Only the whole months
      // left after removing full years are measured on the start date's calendar.
      const days = b.day >= a.day ? b.day - a.day : Math.floor(to) - toSerial(b.year, b.month - 1, a.day, date1904);
      if (mode === 'MD') return days;
      const month = a.month + months % 12;
      // When counting through February of the following year Excel uses the four-year rule even in 2100.
      const extra = month > 14 && (a.year + 1) % 4 === 0 && !isLeap(a.year + 1) ? 1 : 0;
      return toSerial(a.year, month, a.day, date1904) - Math.floor(from) + days + extra;
    }
    default: return NUM;
  }
}

// The Calc date add-in truncates to whole days and counts continuously through 1900.
// Its ordinal day 0 and 1 are December 30 and 31 of year 0. Earlier ordinals are invalid.
function addInDate(serial: number, date1904: boolean): DateParts | undefined {
  const days = serial + offsetOf(date1904);
  if (days < -693594) return undefined;
  const date = fromSerial(days - offsetOf(true) - (days <= -693593 ? 1 : 0), true);
  return Number.isFinite(date.year) ? date : undefined;
}

const dayArgument = present(integer);
const calendarPart = (part: (date: DateParts) => number) => fnAt([dayArgument], ({ book }, serial) => {
  const date = addInDate(serial, book.date1904);
  return date ? part(date) : VALUE;
});

// By whole periods (0), or by how many ends of weeks, months or years lie between (1), as LibreOffice counts.
const calendar = (from: number, to: number, type: number, date1904: boolean, unit: 'week' | 'month' | 'year'): number | CellError => {
  if (type !== 0 && type !== 1) return VALUE;
  if (unit === 'week') {
    if (type === 0) return Math.trunc((to - from) / 7) || 0;
    const monday = (day: number): number => day - ((weekday(day, date1904) + 6) % 7);
    return (monday(to) - monday(from)) / 7;
  }
  const a = addInDate(from, date1904), b = addInDate(to, date1904);
  if (!a || !b) return VALUE;
  let months = (b.year - a.year) * 12 + b.month - a.month;
  if (type === 1) return unit === 'month' ? months : b.year - a.year;
  if (from <= to && b.day < a.day) months--;
  if (from > to && b.day > a.day) months++;
  return unit === 'month' ? months : Math.trunc(months / 12) || 0;
};
const between = (unit: 'week' | 'month' | 'year') =>
  fnAt([dayArgument, dayArgument, present(integer)], (at, from, to, type) => calendar(from, to, type, at.book.date1904, unit));

function easter(year: number): readonly [month: number, day: number] {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return [Math.floor(n / 31), (n % 31) + 1];
}

const fraction = (value: number): number => value - Math.floor(value);

const daysOff: Param<Value> = { ...any, refusesRanges: false }; // the only one of theirs that is gone through in a range
const dateOrError: Param<number | CellError> = { ...number, errors: true }; // NETWORKDAYS.INTL checks the weekend first

export const functions: Functions = {
  DATE: fnAt([{ ...number, emptyIsAbsent: true } as Param<number | undefined>, number, number], ({ book }, year, month, day) => {
    if (book.workbook.dialect === 'opendocument')
      return year === undefined ? VALUE : calcDate(year, month, day, book.date1904) ?? VALUE;
    return date(datePart(year ?? 0), datePart(month), datePart(day), book.date1904);
  }),
  TIME: fnAt([floored, floored, floored], (_, hours, minutes, seconds) => {
    const total = hours * 3600 + minutes * 60 + seconds;
    return total < 0 || Math.max(hours, minutes, seconds) > SHORT ? NUM : (total % 86_400) / 86_400;
  }),
  DATEVALUE: fnAt([text], (at, source) => {
    const found = readNumber(source, at.book.date1904, at.book.workbook.dialect === 'opendocument');
    return found && isDateFormat(found.format) ? Math.floor(found.value) : VALUE; // of a time alone it is 0
  }),
  TIMEVALUE: fnAt([text], ({ book }, source) => {
    const found = readNumber(source, book.date1904, book.workbook.dialect === 'opendocument');
    return found && isDateFormat(found.format) ? Math.round(fraction(found.value) * 86_400_000) / 86_400_000 : VALUE;
  }),
  NOW: fnAt([], (at) => now(at.book.date1904), { volatile: true }),
  TODAY: fnAt([], (at) => Math.floor(now(at.book.date1904)), { volatile: true }),

  YEAR: part('year'),
  MONTH: part('month'),
  DAY: part('day'),
  HOUR: time('hour'),
  MINUTE: time('minute'),
  SECOND: time('second'),

  DAYS: fnAt([number, number], ({ book }, to, from) => (isDay(to, book.date1904) && isDay(from, book.date1904) ? Math.floor(to) - Math.floor(from) : NUM)),
  DAYS360: fnAt([number, number, optional(logical)], (at, from, to, european = false) =>
    (isDay(from, at.book.date1904) && isDay(to, at.book.date1904) ? days360(fromSerial(dayOf(from), at.book.date1904), fromSerial(dayOf(to), at.book.date1904), european) : NUM)),
  DATEDIF: fnAt([number, number, text], (at, from, to, unit) => dateDifference(from, to, unit, at.book.date1904)),
  WEEKDAY: fnAt([number, optional(integer)], (at, serial, type = 1) => {
    if (!isDate(serial, at.book.date1904)) return NUM;
    const day = weekday(serial, at.book.date1904);
    if (type === 3) return (day + 6) % 7;
    const start = WEEK_STARTS[type];
    return start === undefined ? NUM : ((day - start + 7) % 7) + 1;
  }),
  ISOWEEKNUM: fnAt([number], (at, serial) => (isDate(serial, at.book.date1904) ? isoWeek(serial, at.book.date1904) : NUM)),
  WEEKNUM_EXCEL2003: fnAt([number, optional(integer)], (at, serial, type = 1) => weekNumber(serial, type === 2 ? 2 : 1, at.book.date1904)),
  WEEKNUM_OOO: fnAt([number, optional(integer)], (at, serial, type = 1) => weekNumber(serial, type === 1 ? 1 : 21, at.book.date1904)),

  NETWORKDAYS_EXCEL2003: fnAt([number, number, optional(raw)], (at, from, to, off) => workdaysBetween(at, from, to, 1, off)),
  WEEKS: between('week'),
  MONTHS: between('month'),
  YEARS: between('year'),
  DAYSINMONTH: calendarPart(({ year, month }) => daysInMonth(year, month)),
  DAYSINYEAR: calendarPart(({ year }) => isLeap(year) ? 366 : 365),
  WEEKSINYEAR: calendarPart(({ year }) => isoWeek(toSerial(year, 12, 28, true), true)),
  ISLEAPYEAR: calendarPart(({ year }) => isLeap(year) ? 1 : 0),
  EASTERSUNDAY: fnAt([integer], (at, year) => {
    if (year < 0 || (year >= 100 && year < 1583) || year > 9956) return VALUE;
    const full = year < 100 ? year + (year < 30 ? 2000 : 1900) : year;
    // Calc counts real days back to 1583. The 1904 calendar has no fictitious leap day.
    return toSerial(full, ...easter(full), true) + offsetOf(true) - offsetOf(at.book.date1904);
  }),
  DATESTRING: fnAt([number], (at, serial) => {
    const { year, month, day } = fromSerial(serial, at.book.date1904);
    return `${String(year % 100).padStart(2, '0')}年${String(month).padStart(2, '0')}月${String(day).padStart(2, '0')}日`;
  }),

  ...toolPak({
    EDATE: fnAt([number, integer], (at, serial, months) => addMonths(serial, months, at.book.date1904)),
    EOMONTH: fnAt([number, integer], (at, serial, months) => addMonths(serial, months, at.book.date1904, true)),
    YEARFRAC: fnAt([number, number, optional(floored)], ({ book }, from, to, basis = 0) => {
      // Like WORKDAY, YEARFRAC applies the offset twice when looking up a date on the calendar.
      const offset = basis === 2 || basis === 3 ? 0 : offsetOf(book.date1904);
      if (!isBasis(basis) || from < 0 || to < 0 || !isDate(Math.max(from, to) + offset, book.date1904)) return NUM;
      return yearFraction(Math.floor(from) + offset, Math.floor(to) + offset, basis, book.date1904);
    }),
    WEEKNUM: fnAt([number, optional(integer)], (at, serial, type = 1) => weekNumber(serial, type, at.book.date1904)),
    NETWORKDAYS: fnAt([number, number, omittable(raw), optional(raw)], (at, from, to, off, week) => workdaysBetween(at, from, to, pattern(week, at), off)),
    'NETWORKDAYS.INTL': fnAt([dateOrError, dateOrError, omittable(daysOff), omittable(raw)], (at, from, to, free = 1, off) =>
      workdaysBetween(at, from, to, free, off)),
    WORKDAY: fnAt([number, number, omittable(raw)], (at, from, count, off) => workdayAfter(at, from, Math.floor(count), 1, off)),
    'WORKDAY.INTL': fnAt([number, number, omittable(daysOff), omittable(raw)], (at, from, count, free = 1, off) =>
      workdayAfter(at, from, Math.floor(count), free, off)),
  }),
};

// The fourth argument that LibreOffice's NETWORKDAYS has: seven values, from Sunday, that are not 0 for free days.
function pattern(week: Result, at: At): Value {
  if (week === undefined) return 1;
  const values = dereference(week, at);
  if (!(values instanceof Matrix) || values.size !== 7) return typeof values === 'string' ? values : NA;
  const days = values.values.map((value) => (Number(value) ? '1' : '0'));
  return [...days.slice(1), days[0]].join('');
}
