import { expect, test } from 'vitest';
import { append, maxOf, minOf } from './lists.ts';

test('lists may be longer than there can be arguments', () => {
  const list = [5], long = Array.from({ length: 1_000_000 }, (_, i) => i);
  append(list, long);
  expect([list.length, list.at(-1), maxOf(long), minOf(long)]).toEqual([1_000_001, 999_999, 999_999, 0]);
});

test('the largest and the least are those of Math', () => {
  for (const list of [[], [1, 3, 2], [-1], [1, NaN, 2]]) {
    expect([maxOf(list), minOf(list), maxOf(list, 2), minOf(list, 0)]).toEqual([Math.max(...list), Math.min(...list), Math.max(2, ...list), Math.min(0, ...list)]);
  }
});
