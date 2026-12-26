import { expect, test } from 'vitest';
import { pageRange, pagesInRange } from './range.ts';

const chosen = (text: string): number[] => { const range = pageRange(text); return Array.from({ length: 10 }, (_, i) => i + 1).filter(range.has); };

test('a range of pages is single ones and stretches, which may be open', () => {
  expect(chosen('1-3, 5, 8-')).toEqual([1, 2, 3, 5, 8, 9, 10]);
  expect(chosen(' -2; 4–3 ')).toEqual([1, 2, 3, 4]);
  expect(chosen('')).toHaveLength(10);
  expect(() => pageRange('two')).toThrow(RangeError);
  expect(() => pageRange('-')).toThrow(RangeError);
});

test('pages behind the last one that is wanted are not made', () => {
  let made = 0;
  const pages = function* () { while (made < 100) yield ++made; };
  expect([...pagesInRange(pages(), '2, 4')]).toEqual([2, 4]);
  expect(made).toBe(4);
  expect(() => [...pagesInRange([1, 2], '3-')]).toThrow('There are no pages 3-');
  expect([...pagesInRange([])]).toEqual([]);
});
