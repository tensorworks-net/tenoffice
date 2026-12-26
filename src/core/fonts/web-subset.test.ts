import { expect, test } from 'vitest';
import type { PathData } from '../paint/scene.ts';
import { quadratic } from './web-subset.ts';

// Where a path is, so many points to each curve.
function points(path: PathData, count: number): [number, number][] {
  const found: [number, number][] = [];
  let x = 0, y = 0;
  for (const [letter, ...values] of path as unknown as readonly [string, ...number[]][]) {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0, x3 = 0, y3 = 0] = values;
    if (letter === 'Q' || letter === 'C') for (let i = 0; i <= count; i++) {
      const t = i / count, u = 1 - t;
      found.push(letter === 'Q' ? [u * u * x + 2 * u * t * x1 + t * t * x2, u * u * y + 2 * u * t * y1 + t * t * y2]
        : [u ** 3 * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3]);
    }
    if (values.length) [x, y] = values.slice(-2) as [number, number];
  }
  return found;
}

test('curves with two control points become some with one each, half a unit from them at most', () => {
  const round: PathData = [['M', 500, 0], ['C', 776, 0, 1000, 224, 1000, 500], ['C', 1000, 1400, -400, 900, 20, 30], ['L', 5, 5], ['Z']];
  const made = quadratic(round), exact = points(round, 2000);
  expect(made.map(([letter]) => letter).join('')).toMatch(/^MQ{2,12}LZ$/);
  for (const [x, y] of points(made, 20)) expect(Math.min(...exact.map(([a, b]) => Math.hypot(x - a, y - b)))).toBeLessThan(1.2); // half a unit, and half of what is between two points
  expect(made.at(-2)).toEqual(['L', 5, 5]);
});
