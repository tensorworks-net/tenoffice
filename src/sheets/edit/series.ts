// How a few cells go on: 1, 3 with 5, 7; Mon with Tue; Item 1 with Item 2; a date with the next day. As in Excel, cells of
// different kinds that are filled together each go on for themselves.
import { round15 } from '../formula/coerce.ts';
import { daysInMonth, fromSerial, toSerial, weekday } from '../formula/dates.ts';
import type { Scalar } from '../model.ts';
import { isDateCode } from '../number/code.ts';
import { dayName, monthName } from '../number/locale.ts';

export type HowToFill =
  | 'auto'                                 // as above; a number alone is copied
  | 'copy'
  | 'series'                               // a number alone counts up
  | 'days' | 'weekdays' | 'months' | 'years';

export interface SeriesOptions {
  readonly how?: HowToFill;
  readonly lists?: readonly (readonly string[])[]; // that go around, besides the days of the week and the months
  readonly locale?: string;                // of these
  readonly date1904?: boolean;
}

export interface SeriesCell {
  readonly value?: Scalar;                 // absent: empty, or a formula, which are copied
  readonly number?: string;                // the format
}

// Gives the value at an index, counted from the first of these cells: those behind them from their number on, those before
// them negative. Undefined: a copy of the cell that `cells[index mod cells.length]` is.
export function continued(cells: readonly SeriesCell[], options: SeriesOptions = {}): (index: number) => Scalar | undefined {
  if (options.how === 'copy') return () => undefined;
  const lists = [...(options.lists ?? []), ...namesOf(options.locale ?? 'en-US')];
  const runs: { readonly first: number; readonly length: number; readonly at: ((index: number) => Scalar) | undefined }[] = [];
  const kinds = cells.map((cell) => kindOf(cell, lists));
  for (let first = 0, end = 1; first < cells.length; first = end++) {
    while (end < cells.length && kinds[end]!.name === kinds[first]!.name) end++;
    runs.push({ first, length: end - first, at: kinds[first]!.run(cells.slice(first, end).map(({ value }) => value!), options) });
  }
  return (index) => {
    const place = ((index % cells.length) + cells.length) % cells.length, round = Math.floor(index / cells.length);
    const run = runs.findLast(({ first }) => first <= place);
    return run?.at?.(round * run.length + place - run.first);
  };
}

interface Kind {
  readonly name: string;                   // cells beside each other with the same go on together
  run(values: readonly Scalar[], options: SeriesOptions): ((index: number) => Scalar) | undefined;
}

const COPIED: Kind = { name: 'other', run: () => undefined };

function kindOf({ value, number }: SeriesCell, lists: readonly (readonly string[])[]): Kind {
  if (typeof value === 'number') return isDateCode(number) ? (value >= 0 && value < 1 ? TIME : DATE) : NUMBER;
  if (typeof value !== 'string') return COPIED;
  const list = lists.find((one) => one.some((item) => sameItem(item, value)));
  return list ? listKind(list) : numbered(value) ?? COPIED;
}

// ---- numbers ----

const NUMBER: Kind = {
  name: 'number',
  run(values, { how = 'auto' }) {
    if (values.length > 1) return linear(values as number[]);
    return how === 'auto' ? undefined : (index) => round15((values[0] as number) + index);
  },
};

// The straight line through them, which for 1, 3, 5 goes through all.
export function linear(values: readonly number[]): (index: number) => number {
  const { length } = values, step = values[1]! - values[0]!;
  if (values.every((value, i) => round15(values[0]! + i * step) === round15(value))) {
    return (index) => tidy(values[0]! + index * step, step, values[0]!);
  }
  const middle = (length - 1) / 2, mean = values.reduce((sum, value) => sum + value, 0) / length;
  const squares = values.reduce((sum, _, i) => sum + (i - middle) ** 2, 0);
  const slope = values.reduce((sum, value, i) => sum + (i - middle) * (value - mean), 0) / squares;
  return (index) => round15(mean + (index - middle) * slope);
}

// Without what binary fractions leave behind: 0.1, 0.2, 0.3 and not 0.30000000000000004.
function tidy(value: number, ...of: readonly number[]): number {
  const places = Math.max(...of.map((part) => String(round15(part)).split('.')[1]?.length ?? 0));
  return places > 0 && places <= 15 ? Number(value.toFixed(places)) : value;
}

// ---- dates ----

const TIME: Kind = {
  name: 'time',
  run: (values) => (values.length > 1 ? linear(values as number[]) : (index) => round15((values[0] as number) + index / 24)),
};

const DATE: Kind = {
  name: 'date',
  run(values, { how = 'auto', date1904 = false }) {
    const dates = values as readonly number[], first = dates[0]!;
    const unit = how === 'months' || how === 'years' || how === 'weekdays' ? how : 'days';
    if (dates.length === 1) return (index) => later(first, index, unit, date1904);
    const parts = dates.map((date) => fromSerial(date, date1904)), months = parts.map(({ year, month }) => year * 12 + month);
    const step = months[1]! - months[0]!, isEnd = parts.every(({ year, month, day }) => day === daysInMonth(year, month));
    const isMonthly = step !== 0 && months.every((month, i) => month === months[0]! + i * step) &&
      (isEnd || parts.every(({ day }) => day === parts[0]!.day));
    return isMonthly && how !== 'days' ? (index) => later(first, index * step, 'months', date1904, isEnd) : linear(dates);
  },
};

export type DateUnit = 'days' | 'weekdays' | 'months' | 'years';

// A date so many days, working days, months or years after another. Of the 31st some months have none: there it is the last.
export function later(date: number, count: number, unit: DateUnit, date1904 = false, isEnd = false): number {
  if (unit === 'days') return date + count;
  if (unit === 'weekdays') {
    if (!count) return date;
    // Leave one to five days at the end so even a series starting on a weekend ends on a weekday.
    const step = count < 0 ? -1 : 1, days = Math.ceil(Math.abs(count)), weeks = Math.floor((days - 1) / 5);
    const start = weekday(date, date1904);
    let left = (days - 1) % 5 + 1, offset = 0;
    while (left > 0) {
      offset += step;
      const day = (start + offset + 7) % 7;
      if (day !== 0 && day !== 6) left--;
    }
    return date + step * 7 * weeks + offset;
  }
  const { year, month, day } = fromSerial(date, date1904);
  const months = year * 12 + month - 1 + count * (unit === 'years' ? 12 : 1);
  const toYear = Math.floor(months / 12), toMonth = months - toYear * 12 + 1, last = daysInMonth(toYear, toMonth);
  return toSerial(toYear, toMonth, isEnd ? last : Math.min(day, last), date1904) + (date - Math.floor(date));
}

// ---- texts ----

const sameItem = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const known = new Map<string, readonly (readonly string[])[]>();
function namesOf(locale: string): readonly (readonly string[])[] {
  let lists = known.get(locale);
  if (!lists) {
    const names = (count: number, name: (index: number, width: 'long' | 'short') => string) =>
      (['long', 'short'] as const).map((width) => Array.from({ length: count }, (_, i) => name(i, width)));
    const days = names(7, (day, width) => dayName(day, width, locale));
    known.set(locale, (lists = [...days, ...names(12, (month, width) => monthName(month + 1, width, locale))]));
  }
  return lists;
}

function listKind(list: readonly string[]): Kind {
  return {
    name: `list ${list.join()}`,
    run(values) {
      const places = values.map((value) => list.findIndex((item) => sameItem(item, value as string)));
      const around = (index: number): number => ((index % list.length) + list.length) % list.length;
      const step = places.length > 1 ? places[1]! - places[0]! : 1, sample = values[0] as string;
      if (!step || places.some((place, i) => place !== around(places[0]! + i * step))) return undefined;
      return (index) => inCaseOf(sample, list[around(places[0]! + index * step)]!);
    },
  };
}

function inCaseOf(sample: string, text: string): string {
  if (sample.length > 1 && sample === sample.toUpperCase()) return text.toUpperCase();
  return sample === sample.toLowerCase() ? text.toLowerCase() : text;
}

const ORDINALS = new Intl.PluralRules('en', { type: 'ordinal' });
const ENDINGS: Readonly<Record<string, string>> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };

// 'Item 9', 'A001', '1st', '3 days': the number at the end counts, or else that at the beginning. There are four quarters.
function numbered(text: string): Kind | undefined {
  const [, before = '', digits = '', after = ''] = /^(.*?)(\d{1,15})()$/s.exec(text) ?? /^()(\d{1,15})(\D.*)$/s.exec(text) ?? [];
  if (!digits) return undefined;
  const isQuarter = /^(?:q|qtr|quarter) ?$/i.test(before) && Number(digits) >= 1 && Number(digits) <= 4;
  const isOrdinal = before === '' && /^(?:st|nd|rd|th)\b/i.test(after), rest = isOrdinal ? after.slice(2) : after;
  return {
    name: `text ${before}\0${rest}`,
    run(values) {
      const numbers = values.map((value) => parseInt((value as string).slice(before.length), 10) || 0);
      const at = numbers.length > 1 ? linear(numbers) : (index: number) => numbers[0]! + index;
      return (index) => {
        const number = Math.round(at(index)), shown = isQuarter ? ((((number - 1) % 4) + 4) % 4) + 1 : Math.abs(number);
        const text = String(shown).padStart(digits.startsWith('0') ? digits.length : 0, '0');
        return before + text + (isOrdinal ? ENDINGS[ORDINALS.select(shown)]! : '') + rest;
      };
    },
  };
}
