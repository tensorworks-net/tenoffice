import { expect, test } from 'vitest';
import type { Arrow } from '../../drawing/edit/keys.ts';
import { boundsOfElement, elementsIn } from '../paint/hit.ts';
import type { ChartElement } from '../paint/elements.ts';
import { painted } from '../testing.ts';
import type { ChartPart } from './context.ts';
import { newChart } from './data.ts';
import { nextPart, stepPart } from './keys.ts';
import { setTitle } from './parts.ts';
import { at, chartAfter, documentOf, edited } from './testing.ts';

const chart = edited(newChart('column'), (document, selection) => setTitle(document, selection, 'Sales')), elements = elementsIn(painted(chart));
const goes = (from: ChartPart | undefined, direction: Arrow, times: number): ChartElement[] => {
  const seen: ChartElement[] = [];
  for (let part = nextPart(elements, from, direction); part && seen.length < times; part = nextPart(elements, part, direction)) seen.push(part);
  return seen;
};
const key = (element: ChartPart): string => JSON.stringify(element);

test('left and right lead through every part there is, and back', () => {
  const all = goes(undefined, 'right', elements.length);
  expect(new Set(all.map(key))).toEqual(new Set(elements.map(key)));
  expect(goes(all.at(-1), 'left', elements.length - 1)).toEqual(all.toReversed().slice(1));
  expect(nextPart(elements, all.at(-1), 'right')).toEqual(all[0]);
});

test('up and down lead from series to series, not through their points, nor through what belongs to an axis', () => {
  const heads = goes({ element: 'chart' }, 'down', 9), kinds = heads.map(({ element }) => element);
  expect(heads.filter(({ element }) => element === 'series')).toEqual([0, 1, 2].map((series) => ({ element: 'series', series })));
  expect(kinds).toEqual(expect.arrayContaining(['title', 'legend', 'axis']));
  expect(kinds).not.toContain('legendEntry');
  expect(nextPart(elements, { element: 'series', series: 1, point: 2 }, 'up')).toEqual({ element: 'series', series: 1 });
  expect(nextPart(elements, { element: 'series', series: 1, point: 2 }, 'down')).toEqual({ element: 'series', series: 2 });
  expect(nextPart(elements, { element: 'labels', series: 1 }, 'up')).toEqual({ element: 'series', series: 1 });
  expect(nextPart([], undefined, 'down')).toBeUndefined();
});

test('a title is moved and a legend made larger in steps, and what has its place by itself stays', () => {
  const document = documentOf(chart), layout = painted(chart), title: ChartPart = { element: 'title' }, legend: ChartPart = { element: 'legend' };
  const moved = painted(chartAfter(document, stepPart(document, at(title), layout, 'left', { step: 20 })));
  expect(boundsOfElement(moved, title)!.x).toBeCloseTo(boundsOfElement(layout, title)!.x - 20, 0);
  const grown = painted(chartAfter(document, stepPart(document, at(legend), layout, 'right', { grow: true })));
  expect(grown.legend!.width).toBeCloseTo(layout.legend!.width + 6, 1);
  expect(stepPart(document, at({ element: 'series', series: 0 }), layout, 'left').ops).toEqual([]);
  expect(stepPart(document, at(), layout, 'left').ops).toEqual([]);
});
