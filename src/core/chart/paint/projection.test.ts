import { expect, test } from 'vitest';
import type { View3D } from '../model.ts';
import { project, type Point3 } from './projection.ts';

const AREA = { x: 10, y: 20, width: 300, height: 200 }, TURNED: View3D = { rotationX: 15, rotationY: 20, perspective: 30 };
const shape = (view: View3D, area: typeof AREA, height?: number): number => { const { size: [width, high] } = project(view, { area, depth: 0.5, ...(height !== undefined && { height }) }); return high / width; };

test('a box has the proportions of its space, if it does not say how high it is', () => {
  for (const view of [TURNED, { ...TURNED, rightAngles: true }]) {
    expect([shape(view, AREA, 1), shape(view, AREA, 0.75), shape(view, { ...AREA, height: 100 }, 1), shape({ ...view, height: 60 }, AREA, 0.75)]).toEqual([2 / 3, 0.5, 1 / 3, 0.6].map((height) => expect.closeTo(height)));
  }
  expect(shape({ ...TURNED, rightAngles: true }, AREA)).toBeGreaterThan(0.6); // fills it
});

test('the angle of view covers the height that is given, however large the box is', () => {
  const away = (perspective: number, seen: number): number => { // how much smaller what is at the back is says how far away the eye is
    const { at, size: [width, , depth] } = project({ rotationX: 0, rotationY: 0, perspective, height: 50 }, { area: AREA, depth: 0.5, seen }), across = (z: number): number => at([width, 0, z])[0] - at([0, 0, z])[0];
    return depth / (across(0) / across(depth) - 1) + depth / 2;
  };
  for (const [perspective, seen] of [[30, 200], [30, 260], [60, 200]] as const) expect(away(perspective, seen)).toBeCloseTo(seen / 2 / Math.tan(((perspective / 4) * Math.PI) / 180), 0);
});

test.each([ // of 3-D line and area charts that PowerPoint 2021 drew with walls of three colors, in points
  ['2 categories, 6 series', 434, 253, 1.151, 3, { width: 129, box: [35, -23], outline: [15, -1] }],
  ['2 categories, 4 series', 434, 253, 0.864, 2, { width: 177, box: [29, -22], outline: [9, 0] }],
  ['4 categories, 4 series', 434, 253, 0.576, 1, { width: 283, box: [18, -20], outline: [2, 0] }],
  ['4 categories, 2 series', 434, 253, 0.432, 0.5, { width: 383, box: [5, -16], outline: [0, -1] }],
  ['4 categories, 2 series, flat', 634, 153, 0.178, 0.5, { width: 398, box: [-1, -18], outline: [-10, 1] }],
  ['areas, 2 categories, 4 series', 434, 253, 0.576, 2, { width: 223, box: [37, -29], outline: [7, 0] }],
  ['clustered columns', 446, 253, 0.563, 0.18, { width: 371, box: [-6, -8], outline: [0, 0] }],
] as const)('a box is where PowerPoint has it: %s', (_, width, height, high, depth, expected) => {
  const { at, size } = project(TURNED, { area: { x: -width / 2, y: -height / 2, width, height }, seen: height + 15, depth, height: (high * width) / height });
  const points = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => at([x * size[0], y * size[1], z * size[2]])))), middle = (side: 0 | 1): number => (Math.min(...points.map((point) => point[side])) + Math.max(...points.map((point) => point[side]))) / 2;
  const near = (value: number, seen: number): void => { expect(Math.abs(value - seen), `${value} is not ${seen}`).toBeLessThan(3); };
  near(size[0] / 2, expected.width / 2);
  at([size[0] / 2, size[1] / 2, size[2] / 2]).forEach((value, side) => near(value, expected.box[side]!));
  ([0, 1] as const).forEach((side) => near(middle(side), expected.outline[side]));
});

test('all of a box is in its space, and what is near is larger, from however near one looks', () => {
  for (const perspective of [0, 1, 30, 120, 240]) for (const [rotationX, rotationY] of [[15, 20], [90, 0], [-30, 250], [0, 0]] as const) {
    const { at, size: [width, height, depth] } = project({ rotationX, rotationY, perspective }, { area: AREA, depth: 0.5 });
    const corners = [0, width].flatMap((x) => [0, height].flatMap((y) => [0, depth].map((z): Point3 => [x, y, z])));
    const points = corners.map(at), xs = points.map(([x]) => x), ys = points.map(([, y]) => y), where = `${perspective} ${rotationX} ${rotationY}`;
    expect(Math.min(...xs), where).toBeGreaterThan(AREA.x - 0.01);
    expect(Math.max(...xs), where).toBeLessThan(AREA.x + AREA.width + 0.01);
    expect(Math.min(...ys), where).toBeGreaterThan(AREA.y - 0.01);
    expect(Math.max(...ys), where).toBeLessThan(AREA.y + AREA.height + 0.01);
  }
  const { at, size: [width, , depth] } = project({ rotationX: 0, rotationY: 0, perspective: 30 }, { area: AREA, depth: 0.5 });
  const across = (z: number): number => at([width, 0, z])[0] - at([0, 0, z])[0];
  expect(across(0)).toBeGreaterThan(across(depth) * 1.05);
});

test('at right angles the depth goes aside and up by the sines of the angles, in LibreOffice by the angles themselves', () => {
  const slanted = (slant?: (radians: number) => number): number[] => {
    const { at, size: [, , depth] } = project({ rotationX: 15, rotationY: 20, rightAngles: true }, { area: AREA, depth: 0.5 }, slant), [front, back] = [at([0, 0, 0]), at([0, 0, depth])];
    return [(back[0] - front[0]) / depth, (front[1] - back[1]) / depth];
  };
  expect(slanted()).toEqual([expect.closeTo(0.342, 3), expect.closeTo(0.259, 3)]);
  expect(slanted((radians) => radians)).toEqual([expect.closeTo(0.349, 3), expect.closeTo(0.262, 3)]);
});
