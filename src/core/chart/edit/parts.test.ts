import { expect, test } from 'vitest';
import { paragraph, plainText } from '../../text/text.ts';
import { applyAll } from '../../document/op.ts';
import type { Chart } from '../model.ts';
import { painted, textsIn } from '../testing.ts';
import { boundsOfElement, hitTest } from '../paint/hit.ts';
import { newChart } from './data.ts';
import { mapChartSelection } from './elements.ts';
import { formatPart, placePart, removePart, setColor } from './format.ts';
import { setAxis, setCrossing, setElements, setErrorBars, setGridlines, setLabels, setLegend, setPlot, setTitle, setTrendline } from './parts.ts';
import { CHART_COLORS } from './colors.ts';
import { CHART_STYLES, QUICK_LAYOUTS, resetLooks, setColors, setStyle } from './styles.ts';
import { at, chartAfter, documentOf, edited } from './testing.ts';

const chart = (): Chart => newChart('column');
const red = { rgb: 'FF0000' }, solid = { type: 'solid', color: red } as const;

test('a title is given, changed in its own letters, and taken away', () => {
  const titled = edited(chart(), (document, selection) => setTitle(document, selection, 'Sales'));
  expect([plainText(titled.title!.text!).trim(), titled.title!.font!.size, titled.noAutoTitle]).toEqual(['Sales', 14, undefined]);
  const bold: Chart = { ...titled, title: { ...titled.title!, text: { blocks: [paragraph([{ text: 'Sales', props: { bold: true } }])] } } };
  expect(edited(bold, (document, selection) => setTitle(document, selection, 'Costs')).title!.text!.blocks[0]).toMatchObject({ content: [{ text: 'Costs', props: { bold: true } }] });
  const without = edited(titled, (document, selection) => setTitle(document, selection, undefined));
  expect([without.title, without.noAutoTitle]).toEqual([undefined, true]);
  expect(edited(chart(), (document, selection) => setTitle(document, selection, 'Euro'), { element: 'axis', axis: '2' }).axes[1]!.title!.font!.size).toBe(10);
});

test('the ends of an axis do not pass each other', () => {
  const axis = (from: Chart, change: Parameters<typeof setAxis>[3]) => edited(from, (document, selection) => setAxis(document, selection, '2', change));
  const high = axis(chart(), { max: 5 });
  expect(axis(high, { min: 6 }).axes[1]).toMatchObject({ min: 6 });
  expect(axis(high, { min: 6 }).axes[1]!.max).toBeUndefined();
  expect(axis(axis(chart(), { min: 0 }), { logBase: 1 }).axes[1]).toMatchObject({ logBase: 2 });
  expect(axis(axis(chart(), { min: 0 }), { logBase: 10 }).axes[1]!.min).toBeUndefined();
  expect(axis(chart(), { majorUnit: 0 })).toEqual(chart());
  expect(axis(chart(), { displayUnits: 'thousands' }).axes[1]!.displayUnits!.unit).toBe('thousands');
});

test('where axes cross is said for the one that is crossed', () => {
  expect(edited(chart(), (document, selection) => setCrossing(document, selection, '2', 3)).axes.map(({ crossesAt }) => crossesAt)).toEqual([3, undefined]);
});

test('labels for all, for a series, for a point', () => {
  const all = edited(chart(), (document, selection) => setLabels(document, selection, {}));
  expect(all.series.map(({ labels }) => labels!.showValue)).toEqual([true, true, true]);
  const inside = edited(all, (document, selection) => setLabels(document, selection, { showCategory: true, position: 'insideEnd' }), { element: 'series', series: 1 });
  expect(inside.series.map(({ labels }) => [labels!.showCategory, labels!.position])).toEqual([[undefined, undefined], [true, 'insideEnd'], [undefined, undefined]]);
  const single = edited(chart(), (document, selection) => setLabels(document, selection, {}), { element: 'series', series: 0, point: 2 });
  expect(textsIn(painted(single)).filter((text) => text === '3.5')).toHaveLength(1);
  expect(textsIn(painted(single)).filter((text) => text === '4.3')).toHaveLength(0);
  expect(textsIn(painted(edited(all, removePart, { element: 'label', series: 0, point: 2 }))).filter((text) => text === '3.5')).toHaveLength(0);
  expect(edited(all, (document, selection) => setLabels(document, selection, null)).series.some(({ labels }) => labels)).toBe(false);
  expect(edited(all, (document, selection) => setLabels(document, selection, { showValue: false })).series.some(({ labels }) => labels)).toBe(false);
});

test('trendlines and error bars have what their types need', () => {
  const trend = edited(chart(), (document, selection) => setTrendline(document, selection, { type: 'polynomial' }), { element: 'series', series: 0 });
  expect(trend.series[0]!.trendlines).toMatchObject([{ type: 'polynomial', order: 2, line: { fill: { color: { theme: 'accent1' } } } }]);
  const average = edited(trend, (document, selection) => setTrendline(document, selection, { type: 'movingAverage', period: 3 }), { element: 'trendline', series: 0, index: 0 });
  expect(average.series[0]!.trendlines![0]).toMatchObject({ type: 'movingAverage', period: 3 });
  expect(average.series[0]!.trendlines![0]!.order).toBeUndefined();
  expect(edited(newChart('columnStacked'), (document, selection) => setTrendline(document, selection, {})).series[0]!.trendlines).toBeUndefined();
  const bars = edited(newChart('scatter'), (document, selection) => setErrorBars(document, selection, { amount: 'percentage' }));
  expect(bars.series[0]!.errorBars).toMatchObject([{ direction: 'y', amount: 'percentage', value: 5 }, { direction: 'x' }]);
  expect(edited(bars, removePart, { element: 'errorBars', series: 0, index: 1 }).series[0]!.errorBars).toHaveLength(1);
  expect(edited(bars, (document, selection) => setErrorBars(document, selection, null)).series[0]!.errorBars).toBeUndefined();
});

test('options are for the plots that have them, and within their limits', () => {
  const both = newChart('columnLine');
  expect(edited(both, (document, selection) => setPlot(document, selection, { gapWidth: 900 })).plots.map(({ gapWidth }) => gapWidth)).toEqual([500, undefined]);
  expect(edited(both, (document, selection) => setPlot(document, selection, { dropLines: true })).plots.map(({ dropLines }) => Boolean(dropLines))).toEqual([false, true]);
  expect(edited(newChart('waterfall'), (document, selection) => setPlot(document, selection, { gapWidth: 100 })).axes[0]!.gapWidth).toBe(1);
});

test('the look of a series is that of all its points', () => {
  const pointed = edited(chart(), (document, selection) => formatPart(document, selection, { fill: solid }), { element: 'series', series: 0, point: 1 });
  expect(pointed.series[0]!.points).toEqual({ 1: { fill: solid } });
  const all = edited(pointed, (document, selection) => setColor(document, selection, { rgb: '00FF00' }), { element: 'series', series: 0 });
  expect([all.series[0]!.fill, all.series[0]!.points]).toEqual([{ type: 'solid', color: { rgb: '00FF00' } }, undefined]);
  const line = edited(newChart('lineMarkers'), (document, selection) => setColor(document, selection, red), { element: 'series', series: 0 });
  expect(line.series[0]).toMatchObject({ line: { fill: solid, width: 2.25 }, marker: { fill: solid, line: { fill: solid } } });
  expect(line.series[0]!.fill).toBeUndefined();
});

test('letters of the chart are those of all its parts', () => {
  const titled = edited(chart(), (document, selection) => setTitle(document, selection, { blocks: [paragraph([{ text: 'Sales', props: { size: 30, bold: true } }])] }));
  const next = edited(titled, (document, selection) => formatPart(document, selection, { font: { size: 20 } }));
  expect([next.font!.size, next.title!.font!.size, next.title!.text!.blocks[0], next.legend!.font!.size, next.axes[0]!.font!.size]).toMatchObject([20, 24, { content: [{ props: { bold: true } }] }, 20, 20]);
  expect(next.title!.text!.blocks[0]).not.toMatchObject({ content: [{ props: { size: 30 } }] });
});

test('what is dragged is where it was dropped', () => {
  const titled = edited(chart(), (document, selection) => setLabels(document, selection, {})), size = { width: 400, height: 300 };
  for (const element of [{ element: 'legend' }, { element: 'plotArea' }, { element: 'label', series: 0, point: 1 }] as const) {
    const from = boundsOfElement(painted(titled), element)!, to = { ...from, x: from.x + 12, y: from.y - 9 };
    const found = boundsOfElement(painted(edited(titled, (document, selection) => placePart(document, selection, from, to, size), element)), element)!;
    expect([found.x, found.y].map(Math.round), element.element).toEqual([to.x, to.y].map(Math.round));
  }
});

test('every part that can be hit can be taken away or stays as it is', () => {
  const full = edited(chart(), (document, selection) => setElements(document, selection, QUICK_LAYOUTS['complete']!)), layout = painted(full);
  const seen = new Set<string>();
  for (let x = 0; x < 400; x += 5) for (let y = 0; y < 300; y += 5) {
    const element = hitTest(layout, x, y);
    if (!element || seen.has(JSON.stringify(element))) continue;
    seen.add(JSON.stringify(element));
    const without = painted(edited(full, removePart, element));
    if (!['chart', 'plotArea'].includes(element.element)) expect(JSON.stringify(without.scene), JSON.stringify(element)).not.toBe(JSON.stringify(layout.scene));
  }
  expect([...seen].map((one) => JSON.parse(one).element)).toEqual(expect.arrayContaining(['title', 'legend', 'axis', 'axisTitle', 'majorGridlines', 'series', 'label']));
});

test('layouts show what they say, and styles leave it at that', () => {
  for (const kind of ['column', 'lineMarkers', 'pie', 'scatter', 'waterfall'] as const) for (const [name, layout] of Object.entries(QUICK_LAYOUTS)) {
    const next = edited(newChart(kind), (document, selection) => setElements(document, selection, layout));
    expect([Boolean(next.title), next.legend?.position ?? false, Boolean(next.series[0]!.labels)], `${kind} ${name}`).toEqual([layout.title, layout.legend, layout.labels]);
    if (name !== 'complete') continue;
    for (const style of Object.keys(CHART_STYLES)) {
      const styled = edited(next, (document, selection) => setStyle(document, selection, style));
      expect([Boolean(styled.title), styled.legend?.position ?? false, styled.series.length], `${kind} ${name} ${style}`).toEqual([layout.title, layout.legend, next.series.length]);
      expect(painted(styled).scene.length).toBeGreaterThan(0);
    }
  }
});

test('colors go for series, or for the slices of a pie', () => {
  for (const name of Object.keys(CHART_COLORS)) {
    const columns = edited(chart(), (document, selection) => setColors(document, selection, name)), slices = edited(newChart('pie'), (document, selection) => setColors(document, selection, name));
    expect(new Set(columns.series.map(({ fill }) => JSON.stringify(fill))).size, name).toBe(3);
    expect(new Set(Object.values(slices.series[0]!.points!).map(({ fill }) => JSON.stringify(fill))).size, name).toBe(4);
  }
  expect(edited(edited(chart(), (document, selection) => setStyle(document, selection, 'gradient')), (document, selection) => setColors(document, selection, [red])).series[0]!.fill).toMatchObject({ type: 'gradient', stops: [{ color: { rgb: 'FF0000', changes: [['lumMod', 0.7], ['lumOff', 0.3]] } }, { color: red }] });
});

test('reset, a chart looks like a new one', () => {
  for (const kind of ['column', 'lineMarkers', 'pie', 'area'] as const) {
    const changed = edited(edited(newChart(kind), (document, selection) => setStyle(document, selection, 'night')), (document, selection) => setColors(document, selection, 'gray'));
    expect(edited(changed, resetLooks).series, kind).toEqual(newChart(kind).series);
  }
});

test('gridlines, legend: only what is asked for', () => {
  const next = edited(chart(), (document, selection) => setGridlines(document, selection, '1', { major: true }));
  expect(next.axes.map(({ majorGridlines }) => Boolean(majorGridlines))).toEqual([true, true]);
  const placed: Chart = { ...chart(), legend: { position: 'bottom', layout: { x: 0.1, xEdge: true } } };
  expect(edited(placed, (document, selection) => setLegend(document, selection, { position: 'right' })).legend).toEqual({ position: 'right' });
  expect(edited(placed, (document, selection) => setLegend(document, selection, null)).legend).toBeUndefined();
});

test('the selected series is the same after others were moved', () => {
  const document = documentOf(chart()), op = { path: ['shapes', 0, 'chart', 'series'], move: 0, count: 1, to: 2 };
  expect(mapChartSelection(at({ element: 'series', series: 0, point: 1 }), op)).toEqual(at({ element: 'series', series: 2, point: 1 }));
  expect(mapChartSelection(at({ element: 'series', series: 0 }), { path: ['shapes', 0, 'chart', 'series'], at: 0, remove: 1, insert: [] })).toEqual(at());
  expect(chartAfter(document, { ops: [op], selection: undefined })).toEqual(applyAll(document, [op]).shapes[0]!.chart);
});

test('an axis without units has no name for them to be placed', () => {
  const box = { x: 0, y: 0, width: 50, height: 20 }, next = edited(chart(), (document, selection) => placePart(document, selection, box, { ...box, x: 30 }, { width: 400, height: 300 }), { element: 'axisUnits', axis: '2' });
  expect(next.axes[1]!.displayUnits).toBeUndefined();
});
