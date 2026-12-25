import { expect, test } from 'vitest';
import type { ChartElement } from '../../core/chart/paint/elements.ts';
import { isNowhere, sceneBounds } from '../../core/paint/bounds.ts';
import { rectPath, type Item, type Scene } from '../../core/paint/scene.ts';
import { chartPartBox, paintChartParts, paintPictureParts } from './chart.ts';
import { MASKS } from './masks.ts';
import { shown } from './shown.ts';
import { AT_REST, type Look } from './state.ts';

const item = (x: number, y: number, width: number, height: number, source?: ChartElement): Item =>
  ({ type: 'path', path: rectPath({ x, y, width, height }), fill: { type: 'solid', color: [0, 0, 0, 1] }, ...(source && { source }) });
const bar = (series: number, point: number): Item => item(100 * point + 40 * series, 0, 40, 100, { element: 'series', series, point });
const bars = [bar(0, 0), bar(0, 1), bar(1, 0), bar(1, 1)], axis = item(0, 100, 200, 1, { element: 'axis', axis: 'x' }), line = item(0, 40, 300, 10, { element: 'series', series: 0 });
const there = AT_REST, waiting: Look = { ...AT_REST, visible: false };

// Everything that is left, however deep.
const leaves = (scene: Scene): Item[] => scene.flatMap((one) => (one.type === 'group' ? leaves(one.items) : [one]));
const left = (scene: Scene, parts: Record<string, Look>): Item[] => leaves(paintChartParts([{ type: 'group', items: scene }], parts, shown));

test('a chart comes by its series, its categories or its points, after what is behind them', () => {
  const all = [axis, ...bars];
  expect(left(all, { '-3,-3': waiting, '0,-4': waiting, '1,-4': waiting })).toEqual([]);
  expect(left(all, { '-3,-3': there, '0,-4': waiting, '1,-4': waiting })).toEqual([axis]);
  expect(left(all, { '-3,-3': there, '0,-4': there, '1,-4': waiting })).toEqual([axis, bars[0], bars[1]]);
  expect(left(all, { '-3,-3': there, '-4,0': there, '-4,1': waiting })).toEqual([axis, bars[0], bars[2]]);
  expect(left(all, { '-3,-3': there, '0,0': waiting, '0,1': waiting, '1,0': there, '1,1': waiting })).toEqual([axis, bars[2]]);
  expect(left(all, { '0,-4': waiting, '1,-4': waiting })).toEqual([axis]); // the axes are not animated
});

test('an effect reaches over all that comes at once', () => {
  const half: Look = { ...AT_REST, masks: [MASKS.fromLeft(0.5)] };
  const [first, second] = paintChartParts(bars, { '0,-4': half, '1,-4': waiting }, shown);
  expect(sceneBounds([first!]).width).toBeCloseTo(40);  // the bars are at 0 to 40 and 100 to 140: only the first is on the left
  expect(sceneBounds([second!]).width).toBeLessThan(1);
});

test('a line goes as far as the points that are there', () => {
  const end = (...looks: Look[]): number => { const scene = paintChartParts([line], Object.fromEntries(looks.map((look, i) => [`-4,${i}`, look])), shown); return scene.length ? sceneBounds(scene).width : 0; };
  expect(end(there, waiting, waiting, waiting)).toBe(0);
  expect(end(there, there, waiting, waiting)).toBeCloseTo(100, -1);
  expect(end(there, there, there, waiting)).toBeCloseTo(200, -1);
  expect(end(there, there, there, there)).toBe(300);
});

test('a part is as large as what comes with it, wherever the chart is', () => {
  const scene: Scene = [{ type: 'group', items: [axis, ...bars, line], transform: [1, 0, 0, 1, 1000, 0] }];
  expect(chartPartBox(scene, '0,1')).toEqual({ x: 1100, y: 0, width: 40, height: 100 });
  expect(chartPartBox(scene, '1,-4')).toEqual({ x: 1040, y: 0, width: 140, height: 100 });
  expect(chartPartBox(scene, '-4,1')).toEqual({ x: 1100, y: 0, width: 80, height: 100 });
  expect(chartPartBox(scene, '-3,-3')).toEqual({ x: 1000, y: 100, width: 200, height: 1 });
  expect(isNowhere(chartPartBox(scene, '7,-4'))).toBe(true);
});

test('a chart that is only a picture comes from left to right', () => {
  expect(paintPictureParts([line], { '-3,-3': waiting, '0,-4': waiting })).toEqual([]);
  expect(sceneBounds(paintPictureParts([line], { '-3,-3': there, '0,-4': waiting })).width).toBeCloseTo(150, -1);
  expect(paintPictureParts([line], { '-3,-3': there, '0,-4': there })).toEqual([line]);
});
