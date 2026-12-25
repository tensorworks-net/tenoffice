import { expect, test } from 'vitest';
import type { PathData } from '../../paint/scene.ts';
import { distanceTo, flatten, isInside, offsetPolyline, pathOf, pointAlong, splitSegment, subpaths, trimEnd, trimStart } from './path.ts';

const square: PathData = [['M', 0, 0], ['L', 10, 0], ['L', 10, 10], ['L', 0, 10], ['Z']];

test('a path is taken apart and put together again', () => {
  const path: PathData = [['M', 0, 0], ['Q', 5, 5, 10, 0], ['C', 1, 2, 3, 4, 5, 6], ['M', 20, 20], ['L', 30, 20]];
  expect(subpaths(path).flatMap(pathOf)).toEqual(path);
});

test('the halves of a curve lie on it', () => {
  const [before, after] = splitSegment([[0, 0], [5, 10], [10, 0]], 0.5);
  expect(before).toEqual([[0, 0], [2.5, 5], [5, 5]]);
  expect(after).toEqual([[5, 5], [7.5, 5], [10, 0]]);
});

test('a flattened circle stays close to it, and a point is not repeated', () => {
  const k = 5.5228, circle: PathData = [['M', 10, 0], ['C', 10, k, k, 10, 0, 10], ['C', -k, 10, -10, k, -10, 0], ['C', -10, -k, -k, -10, 0, -10], ['C', k, -10, 10, -k, 10, 0], ['Z']];
  const [line] = flatten(circle, 0.01);
  for (const [x, y] of line!.points) expect(Math.hypot(x, y)).toBeCloseTo(10, 1);
  expect(new Set(line!.points.map(String)).size).toBe(line!.points.length);
  expect(line!.points.length).toBeLessThan(80);
});

test('lines are cut short for arrowheads, but never to nothing', () => {
  const [line] = subpaths([['M', 0, 0], ['L', 10, 0], ['L', 10, 10]]);
  expect(pathOf(trimStart(line!, 4))).toEqual([['M', 4, 0], ['L', 10, 0], ['L', 10, 10]]);
  expect(pathOf(trimEnd(line!, 12))).toEqual([['M', 0, 0], ['L', 8, 0]]);
  expect(pathOf(trimStart(line!, 1000))).toHaveLength(2);
  expect([pointAlong(line!, 15), pointAlong(line!, 99)]).toEqual([[10, 5], [10, 10]]);
});

test('a line beside a closed one meets itself at the corners', () => {
  expect(offsetPolyline(flatten(square)[0]!, 1)).toEqual([['M', 1, 1], ['L', 9, 1], ['L', 9, 9], ['L', 1, 9], ['Z']]);
});

test('inside and near', () => {
  const lines = flatten([...square, ['M', 2, 2], ['L', 8, 2], ['L', 8, 8], ['L', 2, 8], ['Z']]);
  expect([isInside(lines, [5, 5]), isInside(lines, [5, 5], 'evenodd'), isInside(lines, [1, 1], 'evenodd'), isInside(lines, [11, 5])]).toEqual([true, false, true, false]);
  expect(distanceTo(lines, [-3, 5])).toBe(3);
});
