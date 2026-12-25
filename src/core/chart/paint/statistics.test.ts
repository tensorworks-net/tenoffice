import { describe, expect, test } from 'vitest';
import { binName, binsOf, boxOf } from './statistics.ts';

const NUMBERS = [1, 2, 2, 3, 5, 5, 6, 8, 9, 10], names = (...of: Parameters<typeof binsOf>): string[] => binsOf(...of).map((bin, i, all) => binName(bin, i, all, of[1] ?? {}, String));

describe('bins', () => {
  test('of a size: a number at a limit is in the bin below it', () => {
    expect(binsOf(NUMBERS, { size: 3 }).map(({ count }) => count)).toEqual([4, 3, 3]);
    expect(names(NUMBERS, { size: 3 })).toEqual(['[1, 4]', '(4, 7]', '(7, 10]']);
  });
  test('or in the one above', () => {
    expect(binsOf(NUMBERS, { size: 4, closed: 'left' }).map(({ count }) => count)).toEqual([4, 4, 2]);
    expect(names(NUMBERS, { size: 4, closed: 'left' })).toEqual(['[1, 5)', '[5, 9)', '[9, 13]']);
  });
  test('as many as asked for, with one for all that is smaller or larger', () => {
    expect(names(NUMBERS, { count: 3 })).toEqual(['[1, 4]', '(4, 7]', '(7, 10]']);
    expect(names(NUMBERS, { size: 2, underflow: 3, overflow: 7 })).toEqual(['≤ 3', '(3, 5]', '(5, 7]', '> 7']);
    expect(binsOf(NUMBERS, { size: 2, underflow: 3, overflow: 7 }).map(({ count }) => count)).toEqual([4, 2, 1, 3]);
  });
  test('all numbers the same, one, none', () => {
    expect(binsOf([4, 4, 4])).toMatchObject([{ count: 3 }]);
    expect(binsOf([])).toEqual([]);
  });
  test('never without end', () => expect(binsOf([0, 1e9], { size: 1 }).length).toBeLessThanOrEqual(500));
});

test('bins of a single value', () => {
  for (const bins of [{}, { count: 4 }, { size: 2 }]) expect(binsOf([7, 7], bins).map(({ count }) => count), JSON.stringify(bins)).toEqual([2]);
});

describe('quartiles', () => {
  test('without the median in both halves, or with it', () => {
    expect(boxOf([1, 2, 3, 4, 5, 6, 7], 'exclusive')).toMatchObject({ first: 2, median: 4, third: 6, low: 1, high: 7, mean: 4 });
    expect(boxOf([1, 2, 3, 4, 5, 6, 7], 'inclusive')).toMatchObject({ first: 2.5, median: 4, third: 5.5 });
  });
  test('what is far from the box is left out of the whiskers', () => expect(boxOf([1, 2, 3, 4, 5, 6, 40])).toMatchObject({ high: 6, outliers: [40] }));
  test('one number, none', () => {
    expect(boxOf([3])).toMatchObject({ low: 3, first: 3, median: 3, third: 3, high: 3 });
    expect(boxOf([])).toBeUndefined();
  });
});
