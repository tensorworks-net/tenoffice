import { expect, test } from 'vitest';
import { countIn, NOTHING, raised, together, type Known } from './known.ts';

const PEOPLE = 200; // more than fit into one chunk
const counts = (known: Known): number[] => Array.from({ length: PEOPLE }, (_, person) => countIn(known, person));
const some = (step: number, times: number): Known => {
  let known = NOTHING;
  for (let person = step; person < PEOPLE; person += step) known = raised(known, person, person * times);
  return known;
};

test('what two know together is the more of either, and the sum is kept', () => {
  const a = some(3, 2), b = some(5, 3), both = together(a, b);
  expect(counts(both)).toEqual(counts(a).map((count, i) => Math.max(count, counts(b)[i]!)));
  expect(counts(together(b, a))).toEqual(counts(both));
  for (const known of [a, b, both, raised(both, 77, 1000)]) expect(known.sum).toBe(counts(known).reduce((sum, count) => sum + count, 0));
});

test('those who know more than others share with them what is the same', () => {
  const a = some(3, 2), more = raised(a, 199, 500);
  expect(counts(a)[199]).toBe(0);
  expect(more.chunks.slice(0, 3)).toEqual(a.chunks.slice(0, 3));
  expect(more.chunks[0]).toBe(a.chunks[0]);
  expect(together(more, a).chunks[1]).toBe(a.chunks[1]);
  expect(together(a, NOTHING)).toBe(a);
});
