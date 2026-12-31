// Dates are days since the beginning of 1900 or 1904, with the time of day as a fraction. In the 1900 system day 60 is
// 29 February 1900, which never was: Lotus 1-2-3 thought so, and Excel has to agree with it.

const MS = 86_400_000;
const EPOCH_1900 = Date.UTC(1899, 11, 30) / MS, EPOCH_1904 = Date.UTC(1904, 0, 1) / MS;
export const LAST_DATE = 2_958_465;        // 31 December 9999
export const offsetOf = (date1904: boolean): number => date1904 ? EPOCH_1904 - EPOCH_1900 : 0;

export interface DateParts {
  readonly year: number;
  readonly month: number;                  // 1 to 12
  readonly day: number;
}

const daysFromCivil = (year: number, month: number, day: number): number => {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day); // Date.UTC would take 0 to 99 for 1900 to 1999
  return date.getTime() / MS;
};

// Months and days may be out of their range, and count on: month 13 is January of the next year.
export function toSerial(year: number, month: number, day: number, date1904 = false): number {
  const days = daysFromCivil(year, month, 1);
  if (date1904) return days - EPOCH_1904 + day - 1;
  const first = days - EPOCH_1900;
  return (first < 61 ? first - 1 : first) + day - 1;
}

// Calc starts DATE at the Gregorian reform and has no fictitious leap day.
// It normalizes the month before the day and limits each argument to a signed short.
export function calcDate(year: number, month: number, day: number, date1904 = false): number | undefined {
  year = Math.trunc(year);
  month = Math.trunc(month);
  day = Math.trunc(day);
  if (year < 0 || year > 32767 || month < -32768 || month > 32767 || day < -32768 || day > 32767) return undefined;
  if (year < 100) year += year < 30 ? 2000 : 1900;
  if (year + Math.floor((month - 1) / 12) > 32767) return undefined;
  const serial = daysFromCivil(year, month, day) - EPOCH_1900;
  return serial >= GREGORIAN ? Math.min(serial, LAST_CALC_DATE) - offsetOf(date1904) : undefined;
}
const GREGORIAN = daysFromCivil(1582, 10, 15) - EPOCH_1900;
const LAST_CALC_DATE = daysFromCivil(32767, 12, 31) - EPOCH_1900;

export function fromSerial(serial: number, date1904 = false): DateParts {
  const day = Math.floor(serial);
  if (!date1904) {
    if (day === 0) return { year: 1900, month: 1, day: 0 };
    if (day === 60) return { year: 1900, month: 2, day: 29 };
  }
  const date = new Date((day + (date1904 ? EPOCH_1904 : EPOCH_1900 + (day < 60 ? 1 : 0))) * MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

// Sunday is 0. The days before March 1900 are off by one, as in Excel.
export const weekday = (serial: number, date1904 = false): number => (((Math.floor(serial) + (date1904 ? 5 : 6)) % 7) + 7) % 7;

export const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate();

interface TimeParts { readonly hour: number; readonly minute: number; readonly second: number }

// To the nearest second, as HOUR, MINUTE and SECOND have it.
export function timeOf(serial: number): TimeParts {
  const seconds = Math.round((serial - Math.floor(serial)) * 86_400) % 86_400;
  return { hour: Math.floor(seconds / 3600), minute: Math.floor(seconds / 60) % 60, second: seconds % 60 };
}

// Calc rounds seconds in isolation. At 10:11:59.6 the minute is still 11.
// Allow for the loss of precision when a small time of day was added to a much larger day number.
export function calcTimeOf(serial: number): TimeParts {
  const seconds = (serial - Math.floor(serial)) * 86_400;
  const tolerance = Math.min(1e-5, Number.EPSILON * Math.max(1, Math.abs(serial)) * 1440);
  const minutes = Math.floor(seconds / 60 + tolerance);
  return { hour: Math.floor(minutes / 60) % 24, minute: minutes % 60, second: Math.round(seconds) % 60 };
}

export function now(date1904 = false): number {
  const date = new Date();
  return toSerial(date.getFullYear(), date.getMonth() + 1, date.getDate(), date1904)
    + (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000) / 86_400;
}
