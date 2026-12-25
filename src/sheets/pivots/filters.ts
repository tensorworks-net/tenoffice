// Filters of the items of a field: by their captions, as dates, and by the totals they have.
import { entryOf } from '../../core/entries.ts';
import { dynamicLimits } from '../edit/filter-tests.ts';
import { compareText } from '../formula/coerce.ts';
import { fromSerial } from '../formula/dates.ts';
import { wildcards } from '../formula/functions/criteria.ts';
import type { PivotFilter, PivotValue } from '../model.ts';

type Test = (value: PivotValue, caption: () => string) => boolean;

// The names of the tests behind 'caption', 'value' and 'date', for something that is compared with one or two others.
type Compared<T> = (value: T, first: T, second: T) => boolean;
const COMPARISONS = <T>(compare: (a: T, b: T) => number): Readonly<Record<string, Compared<T>>> => ({
  Equal: (value, first) => compare(value, first) === 0, NotEqual: (value, first) => compare(value, first) !== 0,
  GreaterThan: (value, first) => compare(value, first) > 0, GreaterThanOrEqual: (value, first) => compare(value, first) >= 0,
  LessThan: (value, first) => compare(value, first) < 0, LessThanOrEqual: (value, first) => compare(value, first) <= 0,
  NewerThan: (value, first) => compare(value, first) > 0, NewerThanOrEqual: (value, first) => compare(value, first) >= 0,
  OlderThan: (value, first) => compare(value, first) < 0, OlderThanOrEqual: (value, first) => compare(value, first) <= 0,
  Between: (value, first, second) => compare(value, first) >= 0 && compare(value, second) <= 0,
  NotBetween: (value, first, second) => compare(value, first) < 0 || compare(value, second) > 0,
});
const NUMBERS = COMPARISONS<number>((a, b) => a - b), TEXTS = COMPARISONS<string>(compareText);
const PATTERNS: Readonly<Record<string, (text: string) => string>> = {
  Equal: (text) => text, BeginsWith: (text) => `${text}*`, EndsWith: (text) => `*${text}`, Contains: (text) => `*${text}*`,
};

// The test of a filter that looks at items alone; undefined for those that look at totals.
export function filterTest(
  { type, values = [], data }: PivotFilter,
  { today = 0, date1904 = false }: { readonly today?: number; readonly date1904?: boolean },
): Test | undefined {
  if (data !== undefined) return undefined;
  const [first, second = first] = values;
  if (type.startsWith('caption')) {
    const name = type.slice(7),
      positive = name.replace(/^Not(?!Equal$|Between$)|^Not(?=Equal$)/, ''),
      pattern = entryOf(PATTERNS, positive);
    if (pattern) {
      const wanted = wildcards(pattern(String(first ?? '')));
      return (_, caption) => wanted.test(caption()) === (name === positive);
    }
    return entryOf(TEXTS, name) && ((_, caption) => entryOf(TEXTS, name)!(caption(), String(first), String(second)));
  }
  const compare = type.startsWith('date') ? entryOf(NUMBERS, type.slice(4)) : undefined;
  if (compare) return (value) => typeof value === 'number' && compare(Math.floor(value), Number(first), Number(second));
  const month = /^M(\d+)$/.exec(type)?.[1],
    quarter = /^Q([1-4])$/.exec(type)?.[1];
  if (month || quarter) {
    return (value) => {
      if (typeof value !== 'number') return false;
      const { month: own } = fromSerial(value, date1904);
      return month ? own === Number(month) : Math.ceil(own / 3) === Number(quarter);
    };
  }
  const span = dynamicLimits(type, { numbers: () => [], today, date1904 });
  return span?.max === undefined ? undefined : (value) => typeof value === 'number' && value >= span.value && value < span.max!;
}

// Which of the numbers that items of the same parent have pass a filter. Those that are equal to the last one do so too.
export function firstOf({ type, values = [], bottom = false }: PivotFilter, numbers: readonly (number | undefined)[]): boolean[] {
  const [first = 0, second = first] = values.map(Number), compare = type.startsWith('value') ? entryOf(NUMBERS, type.slice(5)) : undefined;
  if (compare) return numbers.map((number) => number !== undefined && compare(number, first, second));
  const sorted = numbers.filter((number) => number !== undefined).sort((a, b) => (bottom ? a - b : b - a));
  let last: number | undefined;
  if (type === 'count') last = sorted[Math.min(sorted.length, Math.max(1, first)) - 1];
  else if (type === 'percent' || type === 'sum') {
    const wanted = type === 'sum' ? first : (sorted.reduce((sum, number) => sum + number, 0) * first) / 100;
    let sum = 0;
    for (const number of sorted) { last = number; sum += number; if (sum >= wanted) break; }
  } else return numbers.map(() => true);
  return numbers.map((number) => number !== undefined && last !== undefined && (bottom ? number <= last : number >= last));
}
