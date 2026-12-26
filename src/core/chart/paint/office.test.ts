// Where Office puts the parts of a chart. The numbers are Excel's own (tools/charts/office.ts), as far as they do not
// depend on the widths of letters.
import { describe, expect, test } from 'vitest';
import type { Paint, Rect } from '../../paint/scene.ts';
import type { Chart, DataLabels, Plot, Series } from '../model.ts';
import { data, everyItem, painted, series, textsIn } from '../testing.ts';
import type { ChartElement } from './elements.ts';
import { boundsOfElement } from './hit.ts';
import type { ChartLayout } from './paint.ts';

const LINE = 9 * 1.2207, SIZE = [432, 252] as const;
const AXES: Chart['axes'] = [{ id: 'c', type: 'category', position: 'bottom', crosses: 'v' }, { id: 'v', type: 'value', position: 'left', crosses: 'c', majorGridlines: {}, betweenCategories: true }];
const NAMES = data('A', 'B', 'C', 'D');
const chart = (values: readonly number[], plot: Partial<Plot> = {}, more: Partial<Chart> = {}): Chart => ({
  plots: [{ id: '1', type: 'bar', grouping: 'clustered', axes: ['c', 'v'], ...plot }], series: [series(0, 'Ann', NAMES, data(...values))], axes: AXES, font: { size: 9 }, noAutoTitle: true, ...more,
});
const box = (layout: ChartLayout, element: ChartElement): Rect => {
  const found = boundsOfElement(layout, element);
  if (!found) throw new Error(`no ${JSON.stringify(element)}`);
  return found;
};
const values = (layout: ChartLayout): number[] => textsIn(layout).map(Number).filter((value) => !Number.isNaN(value));
const named = (count: number): Series[] => Array.from({ length: count }, (_, i) => series(i, `Name ${i}`, NAMES, data(1, 2, 3, 4)));

describe('the plot area', () => {
  test('is 11 points from the title and, with its labels, from the legend', () => {
    const layout = painted(chart([4.3, 2.5, 3.5, 4.5], {}, { title: { font: { size: 14 } }, legend: { position: 'bottom', font: { size: 9 } } }), ...SIZE), plot = box(layout, { element: 'plotArea' });
    expect(plot.y).toBeCloseTo(37.09, 1);
    expect(plot.y + plot.height).toBeCloseTo(205.93, 1);
    expect(plot.x + plot.width).toBeCloseTo(421, 1);
  });
  test('has the room that a legend would leave that was put somewhere else', () => {
    const plotOf = (x?: number): Rect => box(painted(chart([1, 2], {}, { legend: { position: 'right', ...(x !== undefined && { layout: { x, y: 0.1, xEdge: true, yEdge: true } }) } }), ...SIZE), { element: 'plotArea' });
    expect(plotOf(0.2)).toEqual(plotOf());
  });
});

describe('the units of a value axis', () => {
  test('leave a line and two more for each', () => {
    // 0 to 5 in steps of a half if ten units and two lines more fit, of one if only five do.
    const heightFor = (units: number): number => 22 + (units + 2) * LINE;
    expect(values(painted(chart([1, 4.5]), 432, heightFor(10) + 1))).toContain(0.5);
    expect(values(painted(chart([1, 4.5]), 432, heightFor(10) - 1))).not.toContain(0.5);
  });
  test('of a radar leave them in its diameter', () => {
    const radar = (height: number): number[] => values(painted(chart([32, 12, 28, 20], { type: 'radar' }), 432, height));
    expect(radar(6 * LINE + 2 * LINE + 30)).toEqual(expect.arrayContaining([0, 10, 20, 30, 40]));
    expect(radar(6 * LINE)).not.toContain(10);
  });
  test('are tenths if there is nothing but zeros', () => {
    expect(values(painted(chart([0, 0]), ...SIZE))).toEqual(expect.arrayContaining([0, 0.1, 0.9, 1]));
  });
  test('are counted from a maximum that is set', () => {
    const found = values(painted(chart([12, 93], {}, { axes: [AXES[0]!, { ...AXES[1]!, max: 150 }] }), ...SIZE));
    expect(found).toEqual(expect.arrayContaining([-10, 10, 130, 150]));
  });
});

test('names stay at an axis on top of nothing but negative values, below it', () => {
  const layout = painted(chart([-1, -2, -3, -4], {}, { axes: AXES.map((axis) => ({ ...axis, majorTicks: 'none' })) }), ...SIZE), plot = box(layout, { element: 'plotArea' }), names = box(layout, { element: 'axis', axis: 'c' });
  expect(names.y).toBeGreaterThanOrEqual(plot.y - 2.1);
  expect(names.y + names.height).toBeLessThan(plot.y + 2 * LINE);
});

describe('a legend below', () => {
  const legendOf = (count: number): { readonly entries: readonly Rect[]; readonly all: Rect } => {
    const layout = painted(chart([], {}, { series: named(count), legend: { position: 'bottom', font: { size: 9 } } }), ...SIZE);
    return { entries: Array.from({ length: count }, (_, entry) => box(layout, { element: 'legendEntry', entry })), all: box(layout, { element: 'legend' }) };
  };
  test('has its entries in one row if they fit', () => {
    const { entries } = legendOf(3);
    expect(new Set(entries.map(({ y }) => y.toFixed(3))).size).toBe(1);
  });
  test('and otherwise in columns of the same width, as many as the fewest rows need', () => {
    const { entries } = legendOf(12), rows = Map.groupBy(entries, ({ y }) => y.toFixed(3)), [first, second] = [...rows.values()];
    expect(rows.size).toBe(2);
    expect(first).toHaveLength(6);
    expect(second!.map(({ x }) => x.toFixed(2))).toEqual(first!.map(({ x }) => x.toFixed(2)));
    expect(second![0]!.y - first![0]!.y).toBeCloseTo(LINE + 5.9, 1);
  });
});

describe('a legend beside the plot', () => {
  const laidOut = (position: 'right' | 'topRight'): Record<'all' | 'first' | 'plot', Rect> => {
    const layout = painted(chart([], {}, { series: named(3), title: { font: { size: 14 } }, legend: { position, font: { size: 9 } } }), ...SIZE);
    return { all: box(layout, { element: 'legend' }), first: box(layout, { element: 'legendEntry', entry: 0 }), plot: box(layout, { element: 'plotArea' }) };
  };
  test('begins with its keys', () => {
    const { all, first } = laidOut('right');
    expect(first.x - all.x).toBeCloseTo(3.97, 1);
  });
  test('moves the plot down in the corner, and its lower edge up', () => {
    const beside = laidOut('right'), corner = laidOut('topRight'), bottom = ({ plot }: typeof beside): number => plot.y + plot.height;
    expect(corner.plot.y - corner.all.y - corner.all.height).toBeCloseTo(5, 1);
    expect(bottom(beside) - bottom(corner)).toBeCloseTo(6, 5);
  });
});

test('the lines in a legend are longer the thicker they are', () => {
  const boxFor = (width: number): Rect => box(painted(chart([], { type: 'line', grouping: 'standard' }, { series: named(1).map((one) => ({ ...one, line: { width } })), legend: { position: 'right', font: { size: 9 } } }), ...SIZE), { element: 'legend' });
  expect(boxFor(3.5).width - boxFor(2.25).width).toBeCloseTo(2 * (15.75 - 12), 5);
});

test('inverted bars are white with a black outline, or have the color that the file gives', () => {
  const colorOf = (paint: Paint | undefined): unknown => (paint?.type === 'solid' ? paint.color.slice(0, 3) : undefined);
  const negative = (more: Partial<Series>): unknown => [...everyItem(painted(chart([], {}, { series: [{ ...series(0, 'Ann', NAMES, data(-2)), invertIfNegative: true, ...more }] }), ...SIZE).scene)]
    .flatMap((item) => (item.type === 'path' && (item.source as ChartElement | undefined)?.element === 'series' ? [{ fill: colorOf(item.fill), line: colorOf(item.stroke?.paint) }] : []))[0];
  expect(negative({})).toEqual({ fill: [255, 255, 255], line: [0, 0, 0] });
  expect(negative({ invertedColor: { rgb: 'FF0000' } })).toEqual({ fill: [255, 0, 0], line: undefined });
});

test('every slice has the whole of its gradient', () => {
  const stops = [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: { rgb: '000000' } }];
  const { scene } = painted({ ...chart([]), plots: [{ id: '1', type: 'pie' }], axes: [], series: [{ ...series(0, 'Ann', NAMES, data(1, 1, 1, 1)), fill: { type: 'gradient', angle: 90, stops } }] }, 252, 252);
  const ends = [...everyItem(scene)].flatMap((item) => (item.type === 'path' && item.fill?.type === 'linear' ? [[item.fill.from[1], item.fill.to[1]]] : []));
  const [[top, middle] = [], [from, bottom] = []] = ends as readonly number[][];
  expect(ends).toEqual([[top, middle], [middle, bottom], [middle, bottom], [top, middle]].map((pair) => pair.map((value) => expect.closeTo(value!, 5))));
  expect([from, bottom! - middle!]).toEqual([expect.closeTo(middle!, 5), expect.closeTo(middle! - top!, 5)]);
});

describe('a pie', () => {
  const pie = (labels?: DataLabels, more: Partial<Series> = {}, all: readonly number[] = [8.2, 3.2, 1.4, 1.2]): ChartLayout =>
    painted({ ...chart([]), plots: [{ id: '1', type: 'pie' }], axes: [], series: [{ ...series(0, 'Ann', NAMES, data(...all)), ...(labels && { labels }), ...more }] }, 252, 252);
  // Slices begin at the center and go from there to the rim.
  const radiusOf = ({ scene }: ChartLayout): number => {
    for (const item of everyItem(scene)) {
      if (item.type !== 'path') continue;
      const [[start, x = 0, y = 0] = [], [line, atX = 0, atY = 0] = []] = item.path as readonly (readonly [string, ...number[]])[];
      if (start === 'M' && line === 'L' && item.path[2]?.[0] === 'C') return Math.hypot(atX - x, atY - y);
    }
    throw new Error('no slice');
  };
  const whole = radiusOf(pie());

  test('gives way to labels that are outside, or may be', () => {
    expect(whole).toBeCloseTo((252 - 22) / 2);
    for (const position of ['outsideEnd', 'bestFit'] as const) expect(radiusOf(pie({ showValue: true, position }))).toBeCloseTo(whole * (7 / 8) - 1.376);
    expect(radiusOf(pie({ showValue: true, position: 'center' }))).toBeCloseTo(whole);
  });
  test('gets smaller when it is pulled apart, but not for a single slice', () => {
    expect(radiusOf(pie(undefined, { explosion: 25 }))).toBeCloseTo(whole / 1.25);
    expect(radiusOf(pie(undefined, { points: { 1: { explosion: 25 } } }))).toBeCloseTo(whole);
  });
  test('has labels where they fit best: in their slices, or else beside them', () => {
    const layout = pie({ showValue: true, position: 'bestFit' }, {}, [500, 490, 10, 0]), radius = radiusOf(layout), middle = (point: number): number => {
      const { x, y, width, height } = box(layout, { element: 'label', series: 0, point });
      return Math.hypot(x + width / 2 - 126, y + height / 2 - 126);
    };
    expect(middle(0)).toBeLessThan(radius);
    expect(middle(1)).toBeLessThan(radius);
    expect(middle(2)).toBeGreaterThan(radius);
  });
});

test('an automatic marker is as large as the width of the line says, though it is not seen', () => {
  const heightAt = (width: number): number => {
    const one = { ...series(0, 'Ann', NAMES, data(1, 2, 3, 4)), line: { width, fill: { type: 'none' } } } as Series;
    return box(painted(chart([], { type: 'line', markers: true }, { series: [one] }), ...SIZE), { element: 'series', series: 0, point: 1 }).height;
  };
  expect(heightAt(3.75) - heightAt(2.25)).toBeCloseTo(4, 5);
  expect(heightAt(6) - heightAt(2.25)).toBeCloseTo(10, 5);
});
