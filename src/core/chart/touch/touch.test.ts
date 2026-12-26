import { expect, test } from 'vitest';
import { ENGLISH } from '../../access/words.ts';
import { richText } from '../../text/text.ts';
import type { Chart, Series } from '../model.ts';
import type { ChartElement } from '../paint/elements.ts';
import { data, everyItem, painted, series } from '../testing.ts';
import { boundsOfElement, clicked, describePart, highlighted, hitTest, type ChartPart } from './index.ts';

const MONTHS = data('May', 'June');
const bars: Chart = {
  plots: [{ id: '1', type: 'bar', axes: ['c', 'v'] }], title: { text: richText('Results') }, legend: { position: 'right' },
  axes: [{ id: 'c', type: 'category', position: 'bottom', crosses: 'v' }, { id: 'v', type: 'value', position: 'left', crosses: 'c', title: { text: richText('Tons') }, majorGridlines: {} }],
  series: [series(0, 'Sales', MONTHS, { values: [3, 1250.5], format: '#,##0.0' }, { labels: { showValue: true }, trendlines: [{ type: 'linear' }] }), series(1, 'Costs', MONTHS, data(4, 5))],
};
const other = (type: 'pie' | 'bubble', ...all: Series[]): Chart => ({ plots: [{ id: '1', type, varyColors: true }], axes: [], series: all });
const said = (chart: Chart, part: ChartPart): string => { const { name, description } = describePart(chart, part, ENGLISH); return [name, description].filter(Boolean).join(': '); };

test('what is under the pointer is called by its series and category, and says its value', () => {
  const chart = painted(bars), { x, y, width, height } = boundsOfElement(chart, { element: 'series', series: 1, point: 1 })!, found = hitTest(chart, x + width / 2, y + height / 2)!;
  expect(found).toEqual({ element: 'series', series: 1, point: 1 });
  expect(said(bars, found)).toBe('Costs, June: 5');
  expect(said(bars, { element: 'series', series: 0, point: 1 })).toBe('Sales, June: 1,250.5');
  expect(said(bars, { element: 'label', series: 0, point: 0 })).toBe('Sales, May: 3.0');
  expect(said(bars, { element: 'series', series: 1 })).toBe('Costs: from 4 to 5');
});

test('slices say what part of the whole they are, and points on two axes where they are', () => {
  expect(said(other('pie', series(0, 'Votes', data('Yes', 'No'), data(30, 10))), { element: 'series', series: 0, point: 0 })).toBe('Votes, Yes: 30 (75%)');
  expect(said(other('bubble', series(0, 'Towns', data(1, 2), data(7, 8), { sizes: data(100, 200) })), { element: 'series', series: 0, point: 1 })).toBe('Towns: (2, 8), size 200');
});

test('everything else has a name, too', () => {
  const names = ([{ element: 'title' }, { element: 'axis', axis: 'c' }, { element: 'axis', axis: 'v' }, { element: 'majorGridlines', axis: 'v' }, { element: 'plotArea' }, { element: 'labels', series: 0 }, { element: 'trendline', series: 0, index: 0 }] as const).map((part) => said(bars, part));
  expect(names).toEqual(['Chart title: Results', 'Horizontal (category) axis', 'Vertical (value) axis: Tons', 'Vertical (value) axis major gridlines', 'Plot area', 'Labels of Sales', 'Linear (Sales)']);
});

test('an entry of the legend says what it stands for', () => {
  expect([0, 1, 2, 9].map((entry) => said(bars, { element: 'legendEntry', entry }))).toEqual(['Sales: from 3.0 to 1,250.5', 'Costs: from 4 to 5', 'Linear (Sales)', 'Legend entry']);
  expect(said(other('pie', series(0, 'Votes', data('Yes', 'No'), data(30, 10))), { element: 'legendEntry', entry: 1 })).toBe('Votes, No: 10 (25%)');
});

test('the first click takes all of a series, all its labels or the legend, and the second one of them', () => {
  const point = { element: 'series', series: 1, point: 0 } as const, label = { element: 'label', series: 1, point: 0 } as const, entry = { element: 'legendEntry', entry: 1 } as const;
  expect([clicked(point), clicked(label), clicked(entry), clicked({ element: 'title' })]).toEqual([{ element: 'series', series: 1 }, { element: 'labels', series: 1 }, { element: 'legend' }, { element: 'title' }]);
  for (const one of [point, label, entry]) expect(clicked(one, clicked(one))).toEqual(one);
  expect(clicked(point, { ...point, point: 1 })).toEqual(point);
  expect(clicked(point, { element: 'series', series: 0 })).toEqual({ element: 'series', series: 1 });
  expect(clicked(point, { element: 'labels', series: 1 })).toEqual({ element: 'series', series: 1 });
});

test('a series stands out when all that is of another one is pale', () => {
  const { scene } = painted(bars), pale = (part: ChartPart | undefined): ChartElement[] => [...everyItem(highlighted(bars, scene, part))].flatMap((item) => (item.type === 'group' && item.opacity === 0.25 ? [item.source as ChartElement] : []));
  const kinds = (part: ChartPart): string[] => [...new Set(pale(part).map((one) => ('series' in one ? `${one.element} ${one.series}` : 'entry' in one ? `entry ${one.entry}` : one.element)))].sort();
  expect(kinds({ element: 'series', series: 0 })).toEqual(['entry 1', 'series 1']);
  expect(kinds({ element: 'legendEntry', entry: 1 })).toEqual(['entry 0', 'entry 2', 'label 0', 'series 0', 'trendline 0']);
  expect(pale({ element: 'series', series: 1, point: 0 })).toContainEqual({ element: 'series', series: 1, point: 1 });
  expect(highlighted(bars, scene, { element: 'title' })).toBe(scene);
  expect(highlighted(bars, scene, undefined)).toBe(scene);
  const again = { ...painted(bars), scene: highlighted(bars, scene, { element: 'series', series: 0 }) }, bar = { element: 'series', series: 1, point: 1 } as const;
  expect(boundsOfElement(again, bar)).toEqual(boundsOfElement(painted(bars), bar));
});
