import { expect, test } from 'vitest';
import { moveOf, offsetsOf, type PlotSpace } from './moves.ts';
import { CATEGORY_AXIS, POINTS, SERIES_AXIS, TITLE, VALUE_AXIS } from './records.ts';

const space: PlotSpace = { width: 0.6, height: 0.5, kind: 'upright' };
const close = (x: number, y: number): unknown => ({ x: expect.closeTo(x, 5), y: expect.closeTo(y, 5) });

test('titles of axes are moved towards the plot, and along their axis', () => {
  expect(moveOf(CATEGORY_AXIS, [100, 10], space)).toEqual(close(0.006, -0.05));
  expect(moveOf(VALUE_AXIS, [100, 10], space)).toEqual(close(0.06, -0.005));
  expect(moveOf(CATEGORY_AXIS, [100, 10], { ...space, kind: 'lying' })).toEqual(close(0.06, -0.005));
  expect(moveOf(VALUE_AXIS, [100, 10], { ...space, isFar: true })).toEqual(close(-0.06, -0.005));
  expect(moveOf(SERIES_AXIS, [100, 10], space)).toBeUndefined();
  expect(moveOf(VALUE_AXIS, [0, 0], space)).toBeUndefined();
});

test('the title of the chart is moved in parts of the chart', () => {
  expect(moveOf(TITLE, [400, -200], undefined)).toEqual(close(0.1, -0.05));
});

test('labels of a pie are moved around it and away from it', () => {
  const pie: PlotSpace = { width: 0.2, height: 0.4, kind: 'pie' };
  expect(moveOf(POINTS, [0, 500], pie, 90)).toEqual(close(0.05, 0));
  expect(moveOf(POINTS, [90, 0], pie, 0)).toEqual(close(0.13, 0.26));
  expect(moveOf(POINTS, [90, 0], pie)).toBeUndefined();
});

test('what is written is read again', () => {
  for (const kind of ['upright', 'lying', 'radar'] as const) for (const isFar of [false, true]) {
    for (const what of [TITLE, VALUE_AXIS, CATEGORY_AXIS, POINTS]) {
      const all = { ...space, kind, isFar }, moved = moveOf(what, [120, -40], all);
      expect(offsetsOf(what, moved, all), `${kind} ${what}`).toEqual(moved ? [120, -40] : [0, 0]);
    }
  }
  expect(offsetsOf(TITLE, { x: 0.5, y: 0.5, xEdge: true, yEdge: true }, space)).toEqual([0, 0]);
});
