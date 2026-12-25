import { expect, test } from 'vitest';
import { atOnce, inSlices, type Steps } from './slices.ts';

function* until(isOver: () => boolean): Steps<string> {
  while (!isOver()) yield;
  return 'done';
}

test('what is done in slices lets others have a turn, what is done at once does not', async () => {
  let turns = 0;
  const timer = setInterval(() => turns++, 1), end = performance.now() + 50;
  expect(atOnce(until(() => performance.now() > end))).toBe('done');
  expect(turns).toBe(0);
  expect(await Promise.all([1, 2].map(() => inSlices(until(() => turns > 2))))).toEqual(['done', 'done']);
  clearInterval(timer);
});
