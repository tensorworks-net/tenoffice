// Where LibreOffice puts the parts of a chart. The numbers are from its own drawings (tools/charts/libreoffice.ts), as far as they
// do not depend on the widths of letters.
import { describe, expect, test } from 'vitest';
import type { Rect, TextItem } from '../../../paint/scene.ts';
import type { Axis, Chart, Plot } from '../../model.ts';
import { data, environment, everyItem, series } from '../../testing.ts';
import type { ChartElement } from '../elements.ts';
import { boundsOfElement } from '../hit.ts';
import { layoutChart, type ChartLayout } from '../paint.ts';
import * as libreOffice from './index.ts';
import { linearScale } from './scale.ts';
import { mm } from './units.ts';

const WIDTH = mm(16_000), HEIGHT = mm(9000), LINE = 9; // points: of letters of 12, whose lines are 13 and 3 pixels high in the tests' fonts
const chart = (values: readonly number[], { plot, x, y, ...more }: Partial<Chart> & { readonly plot?: Partial<Plot>; readonly x?: Partial<Axis>; readonly y?: Partial<Axis> } = {}): Chart => ({
  rules: 'libreOffice', plots: [{ id: '1', type: 'bar', grouping: 'clustered', axes: ['c', 'v'], ...plot }], noAutoTitle: true, font: { size: 9 },
  series: [series(0, 'Ann', data(...values.map((_, i) => 'ABCDEFGHIJKL'[i]!)), data(...values))],
  axes: [{ id: 'c', type: 'category', position: 'bottom', crosses: 'v', majorTicks: 'outside', ...x }, { id: 'v', type: 'value', position: 'left', crosses: 'c', majorTicks: 'outside', betweenCategories: true, ...y }], ...more,
});
const painted = (one: Chart): ChartLayout => layoutChart(one, WIDTH, HEIGHT, { ...environment, libreOffice });
const box = (layout: ChartLayout, element: ChartElement): Rect => {
  const found = boundsOfElement(layout, element);
  if (!found) throw new Error(`no ${JSON.stringify(element)}`);
  return found;
};
const texts = (layout: ChartLayout): TextItem[] => [...everyItem(layout.scene)].filter((item): item is TextItem => item.type === 'text');
const amounts = (layout: ChartLayout): number[] => texts(layout).map(({ text }) => Number(text)).filter((value) => !Number.isNaN(value));

test('the plot area has two percent of the page around it, and its labels two and a half millimeters', () => {
  const plot = box(painted(chart([3, 7])), { element: 'plotArea' }), line = 0.75 * 12; // 9 points are 12 pixels, of which 10 and 2 are above and below the baseline
  expect(plot.x + plot.width).toBeCloseTo(WIDTH * 0.98, 1);
  expect(plot.y).toBeCloseTo(HEIGHT * 0.02 + line / 2, 1);
  expect(plot.y + plot.height).toBeCloseTo(HEIGHT * 0.98 - mm(250) - line, 1);
  expect(plot.x).toBeCloseTo(WIDTH * 0.02 + mm(250) + 4.5, 1);
});

test('where the rules are not loaded the chart is laid out as Excel does it', () => {
  const { rules: _, ...plain } = chart([3, 7]);
  expect(layoutChart(chart([3, 7]), WIDTH, HEIGHT, environment).scene).toEqual(layoutChart(plain, WIDTH, HEIGHT, environment).scene);
});

describe('an axis of amounts', () => {
  const axis: Axis = { id: 'v', type: 'value' }, range = (min: number, max: number, own: Partial<Axis> = {}, most = 10): readonly number[] => {
    const scale = linearScale({ ...axis, ...own }, { min, max }, { most, toZero: true, loose: true });
    return [scale.min, scale.max, scale.major];
  };
  test.each([
    [[3, 7], [0, 8, 1]], [[0.02, 0.031], [0, 0.035, 0.005]], [[980, 1000], [970, 1005, 5]], [[-4, 9], [-6, 10, 2]], [[-33, -31], [-33.5, -30, 0.5]],
    [[1200, 45_000], [0, 50_000, 5000]], [[5, 5], [0, 6, 1]], [[0, 0], [0, 1, 0.1]], [[10, 20], [0, 25, 5]],
  ] as const)('goes for %j from, to and by %j', ([min, max], expected) => expect(range(min, max)).toEqual(expected));
  test('has as many steps as there is room for', () => expect(range(3, 7, {}, 4)).toEqual([0, 8, 2]));
  test('begins and ends where it is told', () => {
    expect(range(3, 7, { max: 9 })).toEqual([0, 9, 1]);
    expect(range(3, 7, { min: 1 })).toEqual([1, 8, 1]);
  });
  test('has two decades at least if it is logarithmic', () => {
    expect(amounts(painted(chart([2, 7], { y: { logBase: 10 } })))).toEqual([0.1, 1, 10]);
    expect(amounts(painted(chart([3, 20], { y: { logBase: 10 } })))).toEqual([1, 10, 100]);
  });
});

describe('names that have no room beside each other', () => {
  const long = (labelFit?: Axis['labelFit']): Chart => chart([1, 2, 3, 4, 5], { x: { ...(labelFit && { labelFit }) }, series: [series(0, 'Ann', data(...['Northern', 'Southern', 'Western', 'Central', 'Eastern'].map((part) => `${part} part of the continent`)), data(1, 2, 3, 4, 5))] });
  const rows = (layout: ChartLayout): number => new Set(texts(layout).filter(({ text }) => /[a-z]/.test(text)).map(({ y }) => Math.round(y))).size, turned = (one: Chart): boolean => painted(one).scene.length > 0 && [...everyItem(painted(one).scene)].some((item) => item.type === 'group' && Math.abs(item.transform?.[1] ?? 0) > 0.5);
  test('are slanted, unless the axis lets them break into lines, lie on each other or stand in two rows', () => {
    expect(turned(long())).toBe(true);
    expect([long({ breaks: true }), long({ overlaps: true })].map(turned)).toEqual([false, false]);
    expect([long({ breaks: true }), long({ overlaps: true })].map((one) => rows(painted(one)))).toEqual([2, 1]);
  });
  test('stand in two rows if they fit there', () => {
    const some = (labelFit: Axis['labelFit']): Chart => chart([1, 2, 3], { x: { ...(labelFit && { labelFit }) }, series: [series(0, 'Ann', data(...['one', 'two', 'three'].map((word) => `the name that says ${word}`)), data(1, 2, 3))] });
    expect(rows(painted(some({ staggered: 'even' })))).toBe(2);
    expect(rows(painted(some({ staggered: 'auto' })))).toBe(1);
  });
});

test('the legend is two millimeters from the edge, its names in line, and those above the plot in rows', () => {
  const several = (position: 'right' | 'top'): Chart => ({ ...chart([1, 2]), series: Array.from({ length: 4 }, (_, i) => series(i, `Name ${i}`, data('A', 'B'), data(1, 2))), legend: { position } });
  const [beside, above] = (['right', 'top'] as const).map((position) => box(painted(several(position)), { element: 'legend' })) as [Rect, Rect];
  expect(WIDTH - beside.x - beside.width).toBeCloseTo(mm(211), 0);
  expect(beside.y + beside.height / 2).toBeCloseTo(HEIGHT / 2, 0);
  expect(beside.height).toBeGreaterThan(4 * LINE);
  expect(above.height).toBeLessThan(2 * LINE + 6);
});

test('labels are above bars, also those that hang down', () => {
  const layout = painted(chart([5, -5], { plot: { labels: { showValue: true, font: { size: 9 } } } })), of = (text: string): number => texts(layout).filter((one) => one.text === text).at(-1)!.y, below = 2 * 0.75; // the baseline is two pixels above the end of a line
  const [high, low] = [0, 1].map((point) => box(layout, { element: 'series', series: 0, point })) as [Rect, Rect];
  expect([high.y - of('5'), low.y - of('-5')]).toEqual([expect.closeTo(mm(100) + below, 1), expect.closeTo(mm(100) + below, 1)]);
});

test('a pie is three and a half millimeters from the edges, and smaller with labels beside it', () => {
  const pie = (labels: Plot['labels']): Rect => box(painted(chart([1], { plot: { type: 'pie', axes: [], ...(labels && { labels }) }, axes: [] })), { element: 'series', series: 0 });
  expect(pie(undefined).height).toBeCloseTo(HEIGHT - 2 * mm(350), 0);
  expect(pie({ showValue: true, position: 'center' }).height).toBeCloseTo(HEIGHT - 2 * mm(350), 0);
  expect(pie({ showValue: true, position: 'outsideEnd' }).height).toBeLessThan(HEIGHT - 2 * mm(350) - LINE);
});
