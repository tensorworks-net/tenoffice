import { expect, test } from 'vitest';
import type { PathData } from '../../../paint/scene.ts';
import { distanceTo, flatten, outlineBounds, pathOf, subpaths, type Point } from '../../geometry/path.ts';
import { outlinesBeside } from './offset.ts';
import { box, oval, polygon } from './testing.ts';

const line = (...[start, ...rest]: readonly Point[]): PathData => [['M', ...start!], ...rest.map((point) => ['L', ...point] as const)];
const boundsOf = (path: PathData): number[] => { const { x, y, width, height } = outlineBounds(path); return [x, y, width, height].map((v) => Math.round(v * 100) / 100); };
const corners = (path: PathData): number[][] => path.flatMap((one) => (one[0] === 'M' || one[0] === 'L' ? [[Math.round(one[1] * 100) / 100, Math.round(one[2] * 100) / 100]] : []));

test('a box gets a larger and a smaller one with sharp corners, and no smaller one where there is no room', () => {
  for (const path of [box(0, 0, 40, 20), pathOf({ segments: subpaths(box(0, 0, 40, 20))[0]!.segments.map((segment) => segment.toReversed()).reverse(), closed: true })]) {
    const made = outlinesBeside(path, 5)!;
    expect(made.map(boundsOf)).toEqual([[-5, -5, 50, 30], [5, 5, 30, 10]]);
    expect(made.map((one) => one.map(([kind]) => kind).join(''))).toEqual(['MLLLZ', 'MLLLZ']);
  }
  for (const by of [10, 11, 25, 100]) expect(outlinesBeside(box(0, 0, 40, 20), by)!.map(boundsOf)).toEqual([[-by, -by, 40 + 2 * by, 20 + 2 * by]]);
  expect(outlinesBeside(box(0, 0, 40, 20), 0)).toEqual([]);
});

test('open lines have one on either side that ends where they end', () => {
  expect(outlinesBeside(line([0, 0], [40, 0]), 5)!.map(corners)).toEqual([[[0, 5], [40, 5]], [[0, -5], [40, -5]]]);
  expect(outlinesBeside(line([0, 0], [40, 0], [40, 30]), 5)!.map(corners)).toEqual([[[0, 5], [35, 5], [35, 30]], [[0, -5], [45, -5], [45, 30]]]);
});

test('a curve stays one, everywhere at the distance', () => {
  const oblong = oval(0, 0, 60, 25, 0.4), at = flatten(oblong, 0.001);
  for (const one of outlinesBeside(oblong, 8)!) {
    expect(one.every(([kind]) => kind !== 'L')).toBe(true);
    for (const { points } of flatten(one, 0.01)) for (const point of points) expect(Math.abs(distanceTo(at, point) - 8)).toBeLessThan(0.02);
  }
  // Rounded corners get wider outside. Inside they are used up, and the corner is sharp.
  const rounded: PathData = [['M', 10, 0], ['L', 50, 0], ['C', 55.523, 0, 60, 4.477, 60, 10], ['L', 60, 50], ['L', 0, 50], ['L', 0, 10], ['C', 0, 4.477, 4.477, 0, 10, 0], ['Z']];
  const [outer, inner] = outlinesBeside(rounded, 10)!;
  expect(outer!.some(([kind]) => kind === 'C')).toBe(true);
  expect(corners(inner!)).toEqual([[10, 10], [50, 10], [50, 40], [10, 40]]);
});

test('a bottleneck parts what is inside', () => {
  const [outer, inner] = outlinesBeside(polygon([0, 0], [40, 0], [40, 17], [60, 17], [60, 0], [100, 0], [100, 40], [60, 40], [60, 23], [40, 23], [40, 40], [0, 40]), 5)!;
  expect(subpaths(outer!)).toHaveLength(1);
  expect(subpaths(inner!).map((part) => boundsOf(pathOf(part)))).toEqual([[5, 5, 30, 30], [65, 5, 30, 30]]);
});

test('an outline that crosses itself keeps its crossings, with all of its tips', () => {
  const star = polygon([0, 0], [72, -216], [144, 0], [-36, -144], [180, -144]);
  const [one, other] = outlinesBeside(star, 18)!.map((path) => ({ count: corners(path).length, bounds: boundsOf(path) })).sort((a, b) => a.bounds[2]! - b.bounds[2]!);
  expect([one!.count, other!.count]).toEqual([6, 6]); // five tips, and back to the first
  expect(one!.bounds[2]!).toBeCloseTo(113.31, 0);
  expect(other!.bounds[2]!).toBeCloseTo(318.7, 0);
});

test('a handle no longer than a rounding error, a needle and the same place twice do no harm', () => {
  const wiggle: PathData = [['M', 507.5965, 105.6914], ['C', 519.8761, 130.2506, 534.2722, 118.4792, 534.2714, 118.4796], ['L', 549.2706, 108.1003], ['L', 545.5852, 77.7559], ['L', 507.5965, 105.6914], ['Z']];
  expect(outlinesBeside(wiggle, 5)).toHaveLength(2);
  const needle = outlinesBeside(polygon([0, 0], [200, 1], [0, 2]), 5)!;
  expect(needle).toHaveLength(1);
  expect(outlineBounds(needle[0]!).width).toBeLessThan(230);
  expect(outlinesBeside(line([5, 5], [5, 5]), 5)).toEqual([]);
  expect(outlinesBeside(line([0, 0], [10, 0], [10, 0], [20, 0]), 5)).toHaveLength(2);
});
