// What there is to say about a list of numbers. Functions of several categories share these.
import { maxOf } from '../../../core/lists.ts';
import type { CellError } from '../../model.ts';
import { DIV0, NUM, NA } from '../values.ts';

export type Answer = number | CellError;
export const MOST_TRIALS = 2 ** 31 - 2; // Excel's limit for binomial coefficients, permutations and samples

export const sum = (list: readonly number[]): number => {
  let total = 0;
  for (const value of list) total += value;
  return total;
};
export const product = (list: readonly number[]): number => (list.length ? list.reduce((a, b) => a * b, 1) : 0);
export const largest = (list: readonly number[]): number => list.reduce((a, b) => (b > a ? b : a), list[0] ?? 0);
export const smallest = (list: readonly number[]): number => list.reduce((a, b) => (b < a ? b : a), list[0] ?? 0);
export const mean = (list: readonly number[]): Answer => (list.length ? sum(list) / list.length : DIV0);

// Retain the correction when the net result is much smaller than the terms.
export function sumOf(count: number, value: (index: number) => number): number {
  let sum = 0, correction = 0;
  for (let i = 0; i < count; i++) {
    const term = value(i), next = sum + term;
    correction += Math.abs(sum) >= Math.abs(term) ? sum - next + term : term - next + sum;
    sum = next;
  }
  return sum + correction;
}

// The sum of squared distances from the mean, with the rounding errors of the mean taken out again.
export function squares(list: readonly number[], middle = sum(list) / list.length): number {
  if (!list.length) return 0;
  let total = 0, error = 0;
  for (const value of list) {
    const distance = value - middle;
    total += distance * distance;
    error += distance;
  }
  return total - (error * error) / list.length;
}
export const variance = (list: readonly number[], sample = true): Answer => {
  // Excel checks both intermediate squares even for a single observation. DEVSQ does not.
  let total = 0, squared = 0;
  for (const value of list) {
    total += value;
    squared += value * value;
  }
  if (!Number.isFinite(squared) || !Number.isFinite(total * total)) return NUM;
  const count = list.length - (sample ? 1 : 0);
  return count > 0 ? squares(list, total / list.length) / count : DIV0;
};
export const deviation = (list: readonly number[], sample = true): Answer => {
  const result = variance(list, sample);
  return typeof result === 'number' ? Math.sqrt(result) : result;
};

// A list that has been sorted here is not sorted again.
const sortedLists = new WeakSet<readonly number[]>();
export function ascending(list: readonly number[]): readonly number[] {
  if (sortedLists.has(list)) return list;
  const sorted = Array.from(Float64Array.from(list).sort());
  sortedLists.add(sorted);
  return sorted;
}
// In a sorted list, how many are less than a value (or, with `same`, equal to it as well).
export function countBelow(sorted: readonly number[], value: number, same = false): number {
  let low = 0, high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! < value || (same && sorted[middle] === value)) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function median(list: readonly number[]): Answer {
  if (!list.length) return NUM;
  const sorted = ascending(list), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

// The values that occur most, in the order they came; none if none does twice.
export function modes(list: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const value of list) counts.set(value, (counts.get(value) ?? 0) + 1);
  const most = maxOf(counts.values(), 1);
  return most === 1 ? [] : [...counts].filter(([, count]) => count === most).map(([value]) => value);
}
export const mode = (list: readonly number[]): Answer => modes(list)[0] ?? NA;

// `k` from 0 to 1. The exclusive kind has no answer for the outermost 1/(n+1).
export function percentile(list: readonly number[], k: number, exclusive = false): Answer {
  const count = list.length;
  if (!count || !(k >= 0 && k <= 1)) return NUM;
  const place = exclusive ? k * (count + 1) - 1 : k * (count - 1);
  if (exclusive && (place < -1e-12 || place > count - 1 + 1e-12)) return NUM;
  const sorted = ascending(list);
  const index = Math.min(count - 1, Math.max(0, Math.floor(place + 1e-12)));
  const fraction = Math.max(0, place - index);
  return index + 1 < count && fraction > 1e-12 ? sorted[index]! + fraction * (sorted[index + 1]! - sorted[index]!) : sorted[index]!;
}
export function quartile(list: readonly number[], quart: number, exclusive = false): Answer {
  const q = Math.floor(quart);
  return q < (exclusive ? 1 : 0) || q > (exclusive ? 3 : 4) ? NUM : percentile(list, q / 4, exclusive);
}

export const nthLargest = (list: readonly number[], n: number): Answer => (n < 1 ? NUM : nthSmallest(list, list.length - Math.ceil(n) + 1));
export const nthSmallest = (list: readonly number[], n: number): Answer => {
  const index = Math.trunc(n);
  return index >= 1 && n <= list.length ? ascending(list)[index - 1]! : NUM;
};
