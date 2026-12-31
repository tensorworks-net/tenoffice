import { expect, test } from 'vitest';
import type { PathData } from '../../paint/scene.ts';
import { transformPath } from './transform.ts';
import { alternating, distanceTo, flatten, isInside, offsetPolyline, outlineBounds, pathOf, pointAlong, reversed, splitSegment, subpaths, trimEnd, trimStart } from './path.ts';

const square: PathData = [['M', 0, 0], ['L', 10, 0], ['L', 10, 10], ['L', 0, 10], ['Z']];

test('an affine transform applies to every control point and preserves the close command', () => {
  const path: PathData = [['M', 0, 1], ['L', 2, 3], ['Q', 4, 5, 6, 7], ['C', 8, 9, 10, 11, 12, 13], ['Z']];
  expect(transformPath(path, [2, 3, -1, 4, 5, -6])).toEqual([
    ['M', 4, -2], ['L', 6, 12], ['Q', 8, 26, 10, 40], ['C', 12, 54, 14, 68, 16, 82], ['Z'],
  ]);
});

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

test('one outline in another becomes a hole, and one in that is filled again', () => {
  const ring = (at: number): PathData => [['M', at, at], ['L', 10 - at, at], ['L', 10 - at, 10 - at], ['L', at, 10 - at], ['Z']];
  const lines = flatten(alternating([...ring(0), ...ring(2), ...ring(4), ['M', 20, 0], ['L', 30, 0], ['L', 30, 10], ['Z']]));
  expect([[1, 1], [3, 3], [5, 5], [28, 3]].map((at) => isInside(lines, at as [number, number]))).toEqual([true, false, true, true]);
  const right: PathData = [...ring(0), ...pathOf(reversed(subpaths(ring(2))[0]!))];
  expect(alternating(right)).toBe(right);
});

test('inside and near', () => {
  const lines = flatten([...square, ['M', 2, 2], ['L', 8, 2], ['L', 8, 8], ['L', 2, 8], ['Z']]);
  expect([isInside(lines, [5, 5]), isInside(lines, [5, 5], 'evenodd'), isInside(lines, [1, 1], 'evenodd'), isInside(lines, [11, 5])]).toEqual([true, false, true, false]);
  expect(distanceTo(lines, [-3, 5])).toBe(3);
});

test('the box around an outline goes by the curves and not by their control points', () => {
  expect(outlineBounds([['M', 0, 0], ['Q', 5, 10, 10, 0]])).toEqual({ x: 0, y: 0, width: 10, height: 5 });
  expect(outlineBounds([['M', 0, 0], ['C', 0, 40, 30, 40, 30, 0], ['L', 30, -5]])).toEqual({ x: 0, y: -5, width: 30, height: 35 });
  const { x, width } = outlineBounds([['M', 0, 0], ['C', 60, 0, -30, 20, 30, 20]]), xs = flatten([['M', 0, 0], ['C', 60, 0, -30, 20, 30, 20]], 0.0001).flatMap(({ points }) => points.map(([at]) => at));
  expect([x, x + width]).toEqual([expect.closeTo(Math.min(...xs), 2), expect.closeTo(Math.max(...xs), 2)]);
});

test('a nearly quadratic cubic retains its extremum after rounding in a file', () => {
  const box = outlineBounds([['M', 0, 0], ['C', 1, 10000, 2, 10000, 3, 1.5e-12]]);
  expect(box.height).toBeCloseTo(7500, 8);
  const tiny = outlineBounds([['M', 0, 0], ['C', 1, 1e-14, 2, 0, 3, 0]]);
  expect(tiny.height * 1e14).toBeCloseTo(4 / 9, 12);
});

test('a curve after closing a contour continues from the move', () => {
  expect(outlineBounds([['M', 0, 0], ['L', 2, 2], ['Z'], ['Q', 3, 10, 6, 0]])).toEqual({ x: 0, y: 0, width: 6, height: 5 });
});
