import { expect, test } from 'vitest';
import type { PathData } from '../../../paint/scene.ts';
import { cutOutlines, enclosedAreas } from './cut.ts';
import { areaOf, box, oval, polygon } from './testing.ts';

const line = (...[start, ...rest]: readonly (readonly [number, number])[]): PathData => [['M', ...start!], ...rest.map((point) => ['L', ...point] as const)];
const areas = (paths: readonly PathData[], narrow?: number) => enclosedAreas(paths, narrow)!.map((path) => Math.round(areaOf([path]) * 100) / 100);
const cut = (...paths: readonly PathData[]) => cutOutlines(paths.map((path) => ({ path })))!;

test('every place that lines close in is an area, and the ends of lines are not', () => {
  // four lines that cross like a hash: only the middle is closed in
  expect(areas([line([0, 10], [40, 10]), line([0, 30], [40, 30]), line([10, 0], [10, 40]), line([30, 0], [30, 40])])).toEqual([400]);
  expect(areas([line([0, 0], [10, 10]), line([10, 10], [20, 0])])).toEqual([]);
  // a line into a box cuts it only if it goes all the way through
  expect(areas([box(0, 0, 20, 20), line([10, 10], [30, 10])])).toEqual([400]);
  expect(areas([box(0, 0, 20, 20), line([-5, 5], [30, 5])])).toEqual([100, 300]);
});

test('a hole is an area of its own, and one that nothing touches stays a hole in what is around it', () => {
  expect(areas([box(0, 0, 30, 30), box(10, 10, 10, 10)])).toEqual([800, 100]);
  // two boxes that a line leads between: it closes nothing in
  expect(areas([box(0, 0, 10, 10), box(20, 0, 10, 10), line([10, 5], [20, 5])])).toEqual([100, 100]);
  // the place in the middle of a frame of four boxes that no shape covers
  expect(areas([box(0, 0, 30, 10), box(0, 20, 30, 10), box(0, 0, 10, 30), box(20, 0, 10, 30)]).filter((area) => area === 100)).toHaveLength(9);
});

test('nothing is made that is narrower than was asked for', () => {
  const boxes = [box(0, 0, 100, 100), box(99.98, 0, 100, 100)];
  expect(areas(boxes, 0.01)).toEqual([9998, 2, 9998]);
  expect(areas(boxes, 0.03)).toHaveLength(2);
});

test('outlines are cut at every meeting point and where they start', () => {
  const pieces = cut(box(0, 0, 20, 20), box(10, 10, 20, 20));
  expect(pieces.map(({ outline, path }) => [outline, path.length])).toEqual([[0, 3], [0, 3], [0, 3], [1, 2], [1, 5], [1, 2]]);
  expect(pieces.every(({ path }) => path.at(-1)![0] !== 'Z')).toBe(true);
  // an edge that two share is there for both of them
  expect(cut(box(0, 0, 10, 10), box(10, 0, 10, 10))).toHaveLength(5);
  // one that crosses itself
  expect(cut(polygon([0, 0], [20, 20], [20, 0], [0, 20]))).toHaveLength(3);
});

test('what nothing meets stays as it is, also where a closed one is only touched at its start', () => {
  const whole = cut(box(0, 0, 10, 10), box(10, 10, 10, 10), line([50, 50], [60, 60]));
  expect(whole.map(({ outline, isWhole = false }) => [outline, isWhole])).toEqual([[0, false], [0, false], [1, true], [2, true]]);
});

test('an ellipse begins nowhere, and touches a side only once, however long it is', () => {
  for (const [width, height] of [[20, 20], [5, 320], [640, 10], [80, 60]] as const) {
    const pieces = cutOutlines([{ path: box(0, 0, width, height) }, { path: oval(width / 2, height / 2, width / 2, height / 2), isRound: true }], Math.min(width, height) / 10_000)!;
    expect(pieces.map(({ outline }) => outline)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1]);
  }
  expect(cutOutlines([{ path: box(0, 0, 20, 20) }, { path: oval(30, 10, 10, 10), isRound: true }])!.map(({ outline, isWhole = false }) => [outline, isWhole])).toEqual([[0, false], [0, false], [1, true]]);
});
