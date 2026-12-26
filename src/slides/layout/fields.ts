// What fields show: the slide's number, and dates in PowerPoint's thirteen ways, in the language of the text.
import type { TextField } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';

type Say = (date: Date, language: string) => string;
const say = (options: Intl.DateTimeFormatOptions): Say => (date, language) => new Intl.DateTimeFormat(language, options).format(date).replace(/\u202f/g, ' ');
const joined = (separator: string, ...parts: readonly Intl.DateTimeFormatOptions[]): Say => (date, language) => parts.map((part) => say(part)(date, language)).join(separator);
const either = (english: Say, others: Say): Say => (date, language) => (/^en\b/.test(language) ? english : others)(date, language);

const day = { day: 'numeric' } as const, month = { month: 'long' } as const, short = { month: 'short' } as const, year = { year: 'numeric' } as const, shortYear = { year: '2-digit' } as const;
const numbers = { ...year, month: 'numeric', ...day } as const, minutes = { hour: 'numeric', minute: '2-digit' } as const, withSeconds = { ...minutes, second: '2-digit' } as const;
const plain = (options: Intl.DateTimeFormatOptions) => say({ ...options, hourCycle: 'h23', hour: '2-digit' });

const DATES: Readonly<Record<string, Say>> = {
  datetime1: say(numbers),                                       // 10/12/2027
  datetime2: say({ weekday: 'long', ...month, ...day, ...year }),  // Tuesday, October 12, 2027
  datetime3: either(joined(' ', day, month, year), say({ ...day, ...month, ...year })), // 12 October 2027
  datetime4: say({ ...month, ...day, ...year }),                 // October 12, 2027
  datetime5: joined('-', { day: '2-digit' }, short, shortYear),  // 12-Oct-27
  datetime6: joined(' ', month, shortYear),                      // October 27
  datetime7: joined('-', short, shortYear),                      // Oct-27
  datetime8: joined(' ', numbers, minutes),                      // 10/12/2027 4:28 PM
  datetime9: joined(' ', numbers, withSeconds),                  // 10/12/2027 4:28:34 PM
  datetime10: plain(minutes),                                    // 16:28
  datetime11: plain(withSeconds),                                // 16:28:34
  datetime12: say(minutes),                                      // 4:28 PM
  datetime13: say(withSeconds),                                  // 4:28:34 PM
};

const ENGLISH = 'en-US';
// The language, if there are dates in it. A file may say anything.
function known(language: string): string {
  try { return Intl.DateTimeFormat.supportedLocalesOf(language)[0] ?? ENGLISH; } catch { return ENGLISH; }
}

export function fieldText({ field, text }: TextField, number: number | undefined, now: Date | undefined, language = ENGLISH): string {
  if (field === 'slidenum') return number === undefined ? text : String(number);
  return now ? (entryOf(DATES, field) ?? (field === 'datetime' ? DATES['datetime1'] : undefined))?.(now, known(language)) ?? text : text;
}
