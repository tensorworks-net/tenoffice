// Days since the end of 1899, the time being the part of the day: as in Excel, but without its false leap day in 1900.
const DAY = 86_400_000, START = Date.UTC(1899, 11, 30);

// The year in a file is absolute. Date.UTC treats years 0 through 99 as dates
// in the 1900s, a century which also has a different first leap year.
export function dayOf(year: number, month: number, day: number): number {
  const time = year >= 100 ? Date.UTC(year, month - 1, day) : new Date(0).setUTCFullYear(year, month - 1, day);
  return (time - START) / DAY;
}

export const dateOf = (days: number): Date => new Date(START + Math.round(days * DAY));

/** The wall-clock spelling used for a DATE cache, without a timezone. */
export function dateText(days: number): string | undefined {
  const date = dateOf(days), year = date.getUTCFullYear();
  if (!(year >= 0 && year <= 9999)) return undefined;
  return date.toISOString().slice(0, date.getUTCMilliseconds() ? 23 : 19);
}

// A file stores a date, or a date and time. An explicit zone on a document
// timestamp gives an instant and must be accounted for before dropping it.
const ISO = /^(\d{4,5})-(\d\d?)-(\d\d?)(?:[T ](\d\d?):(\d\d)(?::(\d\d(?:\.\d+)?))?)?(?:Z|([+-])(\d\d):(\d\d))?$/;
export function daysOf(text: string, extended = false): number | undefined {
  const match = ISO.exec(text);
  if (!match || !extended && match[1]!.length !== 4) return undefined;
  const [, year, month, day, hour = '0', minute = '0', second = '0', zone, zh = '0', zm = '0'] = match;
  const y = Number(year), m = Number(month), d = Number(day), h = Number(hour), min = Number(minute), sec = Number(second);
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || min > 59 || sec >= 60
    || Number(zh) > 14 || Number(zm) > 59 || Number(zh) === 14 && Number(zm)) return undefined;
  const date = dayOf(y, m, d);
  if (d > 28 && dateOf(date).getUTCDate() !== d) return undefined;
  const offset = (Number(zh) * 60 + Number(zm)) * (zone === '-' ? -1 : 1);
  return date + ((h * 60 + min - offset) * 60 + sec) / 86_400;
}
