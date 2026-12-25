// The calendars that a format can ask for by Windows' numbers: [$-1060000] is the Islamic one. The browser's Intl knows them.
import { dateFormat, partOf } from './locale.ts';

export type Calendar =
  'japanese' | 'taiwanese' | 'korean' | 'thai' | 'islamic-tbla' | 'islamic-umalqura' | 'persian' | 'hebrew' | 'chinese' | 'dangi';

const CALENDARS: Readonly<Record<number, Calendar>> = {
  0x03: 'japanese', 0x04: 'taiwanese', 0x05: 'korean', 0x06: 'islamic-tbla', 0x07: 'thai', 0x08: 'hebrew', 0x16: 'persian',
  0x17: 'islamic-umalqura', 0x0e: 'chinese', 0x0f: 'chinese', 0x11: 'chinese', 0x12: 'dangi', 0x13: 'chinese', 0x14: 'dangi',
  0x15: 'chinese', // by the moon
};
// Those that have the months of ours, and count the years from another one
const YEARS: Partial<Readonly<Record<Calendar, number>>> = { korean: 2333, thai: 543, japanese: 0, taiwanese: 0 };
const OF_LANGUAGE: Readonly<Record<number, Calendar>> = { 0x411: 'japanese', 0x404: 'taiwanese' }; // whose e and g mean something without a calendar

export const calendarOf = (calendar: number | undefined, language: number | undefined): Calendar | undefined =>
  CALENDARS[calendar ?? 0] ?? OF_LANGUAGE[language ?? 0];

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly name?: (width: 'long' | 'short', locale: string) => string; // the month's, unless it is one of ours
}

export function dateIn(calendar: Calendar | undefined, date: Date): CalendarDate {
  const years = calendar === undefined ? 0 : YEARS[calendar];
  if (years !== undefined) return { year: date.getUTCFullYear() + years, month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  const format = dateFormat(`en-US-u-ca-${calendar}`, { year: 'numeric', month: 'numeric', day: 'numeric' });
  const yearAt = (at: Date): number => Number(partOf(format, at, 'relatedYear') || partOf(format, at, 'year')),
    dayAt = (at: Date): number => Number(partOf(format, at, 'day'));
  const year = yearAt(date), day = dayAt(date), month = Number(partOf(format, date, 'month'));
  return {
    year, day,
    month: calendar === 'chinese' || calendar === 'dangi' || calendar === 'hebrew' ? monthOfYear(date, yearAt, dayAt) : month,
    name: (width, locale) =>
      partOf(dateFormat(`${locale}-u-ca-${calendar}-nu-latn`, { month: width, day: 'numeric' }), date, 'month'),
  };
}

// Leap months are counted like others, as Windows does: a year may have thirteen.
function monthOfYear(date: Date, yearAt: (at: Date) => number, dayAt: (at: Date) => number): number {
  const year = yearAt(date);
  for (let month = 1, at = date; ; month++) {
    at = new Date(at.getTime() - dayAt(at) * 86_400_000); // the last day of the month before
    if (yearAt(at) !== year || month === 13) return month;
  }
}

// The year in the emperor's reign, and the reign's name in its three lengths: 'R', '令', '令和'.
export function japaneseEra(date: Date): { readonly year: number; readonly names: readonly [string, string, string] } {
  const long = dateFormat('ja-JP-u-ca-japanese', { era: 'long', year: 'numeric' }),
    narrow = dateFormat('en-US-u-ca-japanese', { era: 'narrow', year: 'numeric' });
  const name = partOf(long, date, 'era');
  return {
    year: Number(partOf(narrow, date, 'year')) || 1,
    names: [partOf(narrow, date, 'era').slice(0, 1), name.slice(0, 1), name],
  };
}
