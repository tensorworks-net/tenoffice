import { expect, test } from 'vitest';
import type { View3D } from '../model.ts';
import { project, type Point3 } from './projection.ts';

const AREA = { x: 10, y: 20, width: 300, height: 200 }, TURNED: View3D = { rotationX: 15, rotationY: 20, perspective: 30 };
const shape = (view: View3D, depth: number): number => { const { size: [width, height] } = project(view, depth, AREA); return height / width; };

test('a turned box is lower the deeper it is, if it does not say how high it is', () => {
  expect([0, 0.1, 0.33, 0.72].map((depth) => shape(TURNED, depth))).toEqual([1.05, 0.91, 0.69, 0.49].map((height) => expect.closeTo(height, 2)));
  expect([0, 0.72].map((depth) => shape({ ...TURNED, height: 60 }, depth))).toEqual([0.6, 0.6].map((height) => expect.closeTo(height)));
});

test('all of a box is in its space, and what is near is larger, from however near one looks', () => {
  for (const perspective of [0, 1, 30, 120, 240]) for (const [rotationX, rotationY] of [[15, 20], [90, 0], [-30, 250], [0, 0]] as const) {
    const { at, size: [width, height, depth] } = project({ rotationX, rotationY, perspective }, 0.5, AREA);
    const corners = [0, width].flatMap((x) => [0, height].flatMap((y) => [0, depth].map((z): Point3 => [x, y, z])));
    const points = corners.map(at), xs = points.map(([x]) => x), ys = points.map(([, y]) => y), where = `${perspective} ${rotationX} ${rotationY}`;
    expect(Math.min(...xs), where).toBeGreaterThan(AREA.x - 0.01);
    expect(Math.max(...xs), where).toBeLessThan(AREA.x + AREA.width + 0.01);
    expect(Math.min(...ys), where).toBeGreaterThan(AREA.y - 0.01);
    expect(Math.max(...ys), where).toBeLessThan(AREA.y + AREA.height + 0.01);
  }
  const { at, size: [width, , depth] } = project({ rotationX: 0, rotationY: 0, perspective: 30 }, 0.5, AREA);
  const across = (z: number): number => at([width, 0, z])[0] - at([0, 0, z])[0];
  expect(across(0)).toBeGreaterThan(across(depth) * 1.05);
});

test('at right angles the depth goes aside and up by the sines of the angles, in LibreOffice by the angles themselves', () => {
  const slanted = (slant?: (radians: number) => number): number[] => {
    const { at, size: [, , depth] } = project({ rotationX: 15, rotationY: 20, rightAngles: true }, 0.5, AREA, slant), [front, back] = [at([0, 0, 0]), at([0, 0, depth])];
    return [(back[0] - front[0]) / depth, (front[1] - back[1]) / depth];
  };
  expect(slanted()).toEqual([expect.closeTo(0.342, 3), expect.closeTo(0.259, 3)]);
  expect(slanted((radians) => radians)).toEqual([expect.closeTo(0.349, 3), expect.closeTo(0.262, 3)]);
});
