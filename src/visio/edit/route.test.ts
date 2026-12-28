import { expect, test } from 'vitest';
import type { Rect } from '../../core/paint/scene.ts';
import { routeBetween, type Point } from './route.ts';

const box = (x: number, y: number, width = 100, height = 50): Rect => ({ x, y, width, height }), corners = (way: readonly Point[]): number => way.length - 2;
const crosses = (way: readonly Point[], { x, y, width, height }: Rect): boolean => way.slice(1).some(([bx, by], i) => { const [ax, ay] = way[i]!; return Math.max(ax, bx) > x + 0.1 && Math.min(ax, bx) < x + width - 0.1 && Math.max(ay, by) > y + 0.1 && Math.min(ay, by) < y + height - 0.1; });
const isSquare = (way: readonly Point[]): boolean => way.slice(1).every(([bx, by], i) => Math.abs(bx - way[i]![0]) < 0.1 || Math.abs(by - way[i]![1]) < 0.1);

test('straight on where nothing is in the way', () => {
  expect(routeBetween({ at: [100, 25], side: 'right', box: box(0, 0) }, { at: [200, 25], side: 'left', box: box(200, 0) })).toEqual([[100, 25], [200, 25]]);
});

test('bends in the middle between two shapes', () => {
  expect(routeBetween({ at: [100, 25], side: 'right', box: box(0, 0) }, { at: [200, 125], side: 'left', box: box(200, 100) })).toEqual([[100, 25], [150, 25], [150, 125], [200, 125]]);
});

test('one corner is enough from a side to a top', () => {
  expect(routeBetween({ at: [100, 25], side: 'right', box: box(0, 0) }, { at: [250, 100], side: 'top', box: box(200, 100) })).toEqual([[100, 25], [250, 25], [250, 100]]);
});

test('goes around what stands in between, and keeps away from it', () => {
  const wall = box(140, -60, 40, 170), way = routeBetween({ at: [100, 25], side: 'right', box: box(0, 0) }, { at: [250, 25], side: 'left', box: box(250, 0) }, { around: [wall], apart: 9 });
  expect([crosses(way, wall), isSquare(way), corners(way)]).toEqual([false, true, 4]);
  expect(way.every(([x, y]) => x <= 131.1 || x >= 188.9 || y >= 118.9 || y <= -68.9)).toBe(true);
});

test('leaves the way its side says, even away from where it leads', () => {
  const way = routeBetween({ at: [0, 25], side: 'left', box: box(0, 0) }, { at: [200, 25], side: 'left', box: box(200, 0) });
  expect(way[1]![0]).toBeLessThan(0);
  expect([isSquare(way), crosses(way, box(0, 0))]).toEqual([true, false]);
});

test('the same place twice, and no end at all in sight, are no trouble', () => {
  expect(routeBetween({ at: [5, 5] }, { at: [5, 5] })).toEqual([[5, 5], [5, 5]]);
  const crowd = Array.from({ length: 200 }, (_, i) => box((i % 20) * 60, Math.floor(i / 20) * 60, 50, 50)), start = performance.now();
  expect(isSquare(routeBetween({ at: [25, 55] }, { at: [1100, 540] }, { around: crowd }))).toBe(true);
  expect(performance.now() - start).toBeLessThan(500);
});
