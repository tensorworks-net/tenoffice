// Dates and times in number formats. A date is days since the start of 1900 or 1904, as formula/dates.ts has it.
import { fromSerial, weekday } from '../formula/dates.ts';
import { calendarOf, dateIn, japaneseEra } from './calendar.ts';
import type { Part, Section } from './code.ts';
import { dayName, halfName, languageTag, monthName } from './locale.ts';

const LAST_DAY = 2_958_466, DAYS_1904 = 1462;

// What each part of a section shows, by its index, or undefined for a number that is no date.
export function formatDate(
  value: number, section: Section, locale: string, date1904: boolean,
): { readonly sign: string; readonly parts: readonly (string | undefined)[] } | undefined {
  const { parts } = section;
  // All hours alone, or all minutes or seconds, are a number like others.
  const isOutside = value >= LAST_DAY || (value < 0 && !date1904), all = parts.filter(({ type }) => type !== 'literal');
  if (isOutside && all.length === 1 && all[0]!.type === 'elapsed') {
    const { text } = all[0]!, exact = Math.abs(value) * { h: 24, m: 1440, s: 86_400 }[text[0] as 'h'], whole = text[0] === 's' ? Math.round(exact) : Math.floor(exact);
    const [digits, power] = whole.toExponential(14).split('e') as [string, string];
    const shown = (whole < 1e15 ? String(whole) : digits.replace('.', '').padEnd(Number(power) + 1, '0')).padStart(text.length, '0');
    return { sign: value < 0 ? '-' : '', parts: parts.map(({ type }) => (type === 'elapsed' ? shown : undefined)) };
  }
  // Negative times are something only in the 1904 system.
  if (value >= LAST_DAY || (value < 0 && !date1904)) return undefined;
  const size = Math.abs(value);

  // Time is rounded to seconds, or to what is shown of them, before it is cut into parts, even if only the day is shown.
  const places = Math.max(0, ...parts.map(({ type, text }) => (type === 'subseconds' ? text.length : 0)));
  const unit = 10 ** Math.min(places, 9);
  const ticks = Math.round(Number((size * 86_400 * unit).toPrecision(15)));
  const seconds = Math.floor(ticks / unit),
    subseconds = String(ticks - seconds * unit).padStart(places, '0');
  const days = Math.floor(seconds / 86_400),
    clock = seconds - days * 86_400;
  if (days >= LAST_DAY) return undefined;
  const hour = Math.floor(clock / 3600),
    minute = Math.floor(clock / 60) % 60,
    second = clock % 60;

  const serial = days + (date1904 ? DAYS_1904 : 0),
    date = fromSerial(serial);
  const asDate = (): Date => new Date(Date.UTC(date.year, date.month - 1, date.day));
  const calendar =
    section.calendar === undefined && section.language === undefined ? undefined : calendarOf(section.calendar, section.language);
  const {
    year, month, day, name: ownName,
  } = calendar ? { name: undefined, ...dateIn(calendar, asDate()) } : { name: undefined, ...date };
  const hasHalf = parts.some(({ type }) => type === 'half');
  const hasDay = parts.some(({ type, text }) => type === 'date' && text[0] === 'd' && text.length < 3);

  // All hours there are, if they are shown so anywhere, and so for minutes and seconds
  const totals = new Set(parts.map(({ type, text }) => (type === 'elapsed' ? text[0] : '')));
  const total = (unit: string | undefined): number =>
    unit === 'h' ? Math.floor(seconds / 3600) : unit === 'm' ? Math.floor(seconds / 60) : seconds;

  const show = ({ type, text }: Part): string | undefined => {
    const two = (number: number): string => String(number).padStart(Math.min(text.length, 2), '0');
    switch (type) {
      case 'elapsed':
        return String(total(text[0])).padStart(text.length, '0');
      case 'subseconds':
        return `.${subseconds.slice(0, text.length)}`;
      case 'half':
        return halfText(text, hour, section, locale);
      case 'date':
        break;
      default:
        return undefined;
    }
    switch (text[0]) {
      case 'y': {
        return text.length < 3 ? String(year % 100).padStart(2, '0') : String(year).padStart(4, '0');
      }
      case 'e': {
        const shown = calendar === 'japanese' ? japaneseEra(asDate()).year : calendar === 'taiwanese' ? year - 1911 : year;
        return section.firstYear && shown === 1 ? '元' : String(shown).padStart(Math.min(text.length, 2), '0');
      }
      case 'g':
        return calendar === 'japanese'
          ? japaneseEra(asDate()).names[Math.min(text.length, 3) - 1]
          : calendar === 'taiwanese'
            ? text.length > 2
              ? '中華民國'
              : '民國'
            : '';
      case 'b': {
        // Buddhist years are counted from those of the calendar if that is the Hijri, too
        const shown = (calendar?.startsWith('islamic') ? year : date.year) + 543;
        return text.length < 3 ? String(shown % 100).padStart(2, '0') : String(shown);
      }
      case 'm': {
        if (text.length < 3) return two(month);
        const width = text.length === 3 ? 'short' : 'long',
          name = ownName?.(width, locale) || monthName(month, width, locale, hasDay);
        return text.length === 5 ? name.slice(0, 1) : name;
      }
      case 'd':
        return text.length < 3 ? two(day) : dayName(weekday(serial), text.length === 3 ? 'short' : 'long', locale);
      case 'a':
        return dayName(weekday(serial), text.length === 3 ? 'short' : 'long', locale);
      case 'h':
        return two(totals.has('h') ? total('h') : hasHalf ? hour % 12 || 12 : hour);
      case 'n':
        return two(totals.has('m') ? total('m') : minute);
      case 's':
        return two(totals.has('s') ? total('s') : second);
      default:
        return undefined;
    }
  };
  return { sign: value < 0 ? '-' : '', parts: parts.map(show) };
}

function halfText(text: string, hour: number, { language }: Section, locale: string): string {
  const [morning, afternoon] = text.split('/') as [string, string];
  const own = language !== undefined && languageTag(language) && text.length === 5 ? halfName(hour, locale) : undefined;
  const half = hour < 12 ? morning : afternoon;
  return own ?? (half.length === 1 ? half : half.toUpperCase()); // Excel writes am/pm large, a/p as it is
}
