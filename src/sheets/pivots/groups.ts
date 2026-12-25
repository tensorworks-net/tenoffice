// Items that are grouped: dates by months or years, numbers by steps, and items that somebody put together.
import { fromSerial, timeOf } from '../formula/dates.ts';
import type { PivotCacheField, PivotGroup, PivotValue } from '../model.ts';
import { formatValue, shortDateCode } from '../number/index.ts';
import { itemKey } from './values.ts';

type Steps = Exclude<PivotGroup, { by: 'items' }>;
export interface GroupOptions {
  readonly locale?: string;
  readonly date1904?: boolean;
}
export interface Grouping {
  readonly items: readonly string[];
  readonly place: (value: PivotValue) => number; // of the group a value is in
  readonly start: number;
  readonly end: number;
}

// By steps there is a first group for what is before the start and a last one for what is after the end. Without a start or
// an end those of the data count. `known` are the captions of the groups so far: files have them in the language of who made them.
export function groupBySteps(
  group: Steps, values: readonly PivotValue[],
  known: readonly PivotValue[] = [],
  options: GroupOptions = {},
): Grouping {
  const numbers = values.filter((value) => typeof value === 'number'),
    isDate = group.by !== 'numbers',
    { locale = 'en-US', date1904 = false } = options;
  let least = Infinity,
    most = -Infinity;
  for (const value of numbers) {
    if (value < least) least = value;
    if (value > most) most = value;
  }
  if (!numbers.length) least = most = 0;
  // Of whole days the last one is the day after.
  const { start = least, end = isDate && numbers.every(Number.isInteger) ? most + 1 : most, step = 1 } = group,
    hasBlank = values.length > numbers.length;
  const dateText = (serial: number): string => formatValue(serial, shortDateCode(locale), { locale, date1904 }).text;
  const named = (count: number, code: string, at: (i: number) => number): string[] =>
    Array.from({ length: count }, (_, i) => formatValue(at(i), code, { locale }).text);
  const day = (serial: number) => fromSerial(serial, date1904);

  let inner: string[],
    place: (value: number) => number,
    last = isDate ? `>${dateText(end)}` : `>${end}`;
  switch (group.by) {
    case 'numbers': {
      const count = Math.max(1, Math.min(MOST, Math.ceil((end - start) / step - 1e-9))),
        whole = [start, step, ...numbers].every(Number.isInteger);
      const from = (i: number): number => Number((start + i * step).toPrecision(15)),
        isExact = from(count) === end;
      inner = Array.from(
        { length: count },
        (_, i) => `${from(i)}-${whole && !(isExact && i === count - 1) ? from(i + 1) - 1 : from(i + 1)}`,
      );
      if (!isExact) last = `>${from(count)}`;
      place = (value) => Math.min(count, Math.floor((value - start) / step + 1e-9) + 1);
      break;
    }
    case 'years': {
      const first = day(start).year;
      inner = Array.from({ length: Math.min(MOST, day(end).year - first + 1) }, (_, i) => String(first + i));
      place = (value) => day(value).year - first + 1;
      break;
    }
    case 'quarters':
      inner = ['Qtr1', 'Qtr2', 'Qtr3', 'Qtr4'];
      place = (value) => Math.ceil(day(value).month / 3);
      break;
    case 'months':
      inner = named(12, 'mmm', (i) => 15 + i * 30.4);
      place = (value) => day(value).month;
      break;
    case 'days':
      if (step > 1) {
        const first = Math.floor(start),
          count = Math.max(1, Math.min(MOST, Math.ceil((Math.floor(end) - first + 1) / step)));
        inner = Array.from(
          { length: count },
          (_, i) => `${dateText(first + i * step)} - ${dateText(first + (i + 1) * step - 1)}`,
        );
        place = (value) => Math.floor((value - first) / step) + 1;
      } else {
        inner = named(366, 'd-mmm', (i) => i + 1 + LEAP_YEAR); // all days that a year can have
        place = (value) => {
          const date = day(value);
          return DAYS_BEFORE[date.month - 1]! + date.day;
        };
      }
      break;
    case 'hours':
      inner = named(
        24,
        new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 ? 'h AM/PM' : 'hh',
        (i) => i / 24 + 1e-6,
      );
      place = (value) => timeOf(value).hour + 1;
      break;
    default: // minutes and seconds
      inner = Array.from({ length: 60 }, (_, i) => `:${String(i).padStart(2, '0')}`);
      place = (value) => timeOf(value)[group.by === 'minutes' ? 'minute' : 'second'] + 1;
  }
  const items = [
    hasBlank
      ? group.start === undefined
        ? '(blank)'
        : `<${isDate ? dateText(start) : start} or (blank)`
      : `<${isDate ? dateText(start) : start}`,
    ...inner,
    last,
  ];
  const placeIn = (value: PivotValue): number =>
    typeof value !== 'number' || value < start ? 0 : value > end ? items.length - 1 : Math.min(items.length - 1, place(value));
  if (known.length !== items.length) return { items, start, end, place: placeIn };
  // What is the same as when they were made is called the same.
  const [first, final] = group.span ?? [],
    isSame = start === first && end === final,
    isYearly = isDate && group.by !== 'years' && !(group.by === 'days' && step > 1);
  const kept = items.map((item, i) =>
    typeof known[i] === 'string' && (i === 0 ? start === first : i === items.length - 1 ? end === final : isSame || isYearly)
      ? known[i]
      : item,
  );
  return { items: kept, start, end, place: placeIn };
}
const MOST = 32_000;                       // more items than a field may have
const LEAP_YEAR = 36_525;                  // the last day of 1999
const DAYS_BEFORE = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];

// Items put together by hand: each of the other field is in a group, and new ones are groups of their own.
export function groupByItems(
  { items: places }: Extract<PivotGroup, { by: 'items' }>,
  { items: captions = [] }: Pick<PivotCacheField, 'items'>,
  before: readonly PivotValue[], now: readonly PivotValue[],
): { readonly items: readonly PivotValue[]; readonly places: readonly number[] } {
  const known = new Map(before.map((item, i) => [itemKey(item), places[i]])),
    items = [...captions],
    own = new Map(items.map((item, i) => [itemKey(item), i]));
  return {
    items,
    places: now.map((item) => {
      const key = itemKey(item);
      let place = known.get(key) ?? own.get(key);
      if (place === undefined) own.set(key, (place = items.push(item) - 1));
      return place;
    }),
  };
}
