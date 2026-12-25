import { expect, test } from 'vitest';
import { stackPages } from './stack.ts';

const page = (width: number, height: number) => ({ width, height });
const stack = stackPages([page(100, 200), page(200, 100), page(100, 200)], { scale: 2, gap: 10 });

test('pages are below each other, narrow ones in the middle', () => {
  expect([stack.width, stack.height]).toEqual([420, 1040]);
  expect(stack.places.map(({ x, y }) => [x, y])).toEqual([[110, 10], [10, 420], [110, 630]]);
});

test('only those in sight', () => {
  expect(stack.seen(0, 300)).toEqual([0]);
  expect(stack.seen(400, 700)).toEqual([0, 1, 2]);
  expect(stack.seen(410, 420)).toEqual([]);
  expect(stack.seen(5000, 6000)).toEqual([]);
});

test('a place on a page and back, and the nearest page beside them', () => {
  expect(stack.at(112, 630)).toEqual({ page: 2, x: 1, y: 0 });
  expect(stack.place({ page: 2, x: 1, y: 0 })).toEqual([112, 630]);
  expect(stack.at(0, -50)?.page).toBe(0);
  expect(stack.at(0, 415)).toMatchObject({ page: 0, y: 202.5 });
  expect(stack.at(0, 5000)?.page).toBe(2);
  expect(stackPages([]).at(0, 0)).toBeUndefined();
});
