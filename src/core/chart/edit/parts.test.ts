import { expect, test } from 'vitest';
import { paragraph, plainText } from '../../text/text.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import type { Chart } from '../model.ts';
import { painted, textsIn } from '../testing.ts';
import { boundsOfElement, hitTest } from '../paint/hit.ts';
import type { ChartSelection } from './context.ts';
import { moveCategories, newChart } from './data.ts';
import { mapChartSelection } from './elements.ts';
import { formatPart, insertShape, placePart, removePart, setColor } from './format.ts';
import { setAxis, setCrossing, setElements, setErrorBars, setGridlines, setLabels, setLabelText, setDataTable, setLegend, setPlot, setTitle, setTrendline } from './parts.ts';
import { CHART_COLORS } from './colors.ts';
import { removeSeries } from './series.ts';
import { CHART_STYLES, quickLayouts, resetLooks, resetPart, setColors, setStyle } from './styles.ts';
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

test('what has no letters gets no font', () => {
  const change = { fill: solid, font: { size: 20 } }, lined = edited(newChart('line'), (document, selection) => setPlot(document, selection, { upDownBars: true })), format = (document: unknown, selection: ChartSelection) => formatPart(document, selection, change);
  expect(edited(lined, format, { element: 'downBars', plot: lined.plots[0]!.id }).plots[0]!.upDownBars!.down).not.toHaveProperty('font');
  expect(edited(lined, format, { element: 'plotArea' }).plotArea).toEqual({ fill: solid });
});

test('letters of the chart are those of all its parts', () => {
  const titled = edited(chart(), (document, selection) => setTitle(document, selection, { blocks: [paragraph([{ text: 'Sales', props: { size: 30, bold: true } }])] }));
  const next = edited(titled, (document, selection) => formatPart(document, selection, { font: { size: 20 } }));
  expect([next.font!.size, next.title!.font!.size, next.title!.text!.blocks[0], next.legend!.font!.size, next.axes[0]!.font!.size]).toMatchObject([20, 24, { content: [{ props: { bold: true } }] }, 20, 20]);
  expect(next.title!.text!.blocks[0]).not.toMatchObject({ content: [{ props: { size: 30 } }] });
});

test('what is dragged is where it was dropped', () => {
  const titled = edited(edited(chart(), (document, selection) => setLabels(document, selection, {})), (document, selection) => setTitle(document, selection, 'Sales')), size = { width: 400, height: 300 };
  for (const element of [{ element: 'title' }, { element: 'legend' }, { element: 'plotArea' }, { element: 'label', series: 0, point: 1 }] as const) {
    const from = boundsOfElement(painted(titled), element)!, to = { ...from, x: from.x + 12, y: from.y - 9 };
    const found = boundsOfElement(painted(edited(titled, (document, selection) => placePart(document, selection, from, to, size), element)), element)!;
    expect([found.x, found.y].map(Math.round), element.element).toEqual([to.x, to.y].map(Math.round));
  }
});

test('every part that can be hit can be taken away or stays as it is', () => {
  const full = edited(chart(), (document, selection) => setElements(document, selection, quickLayouts(chart())['complete']!)), layout = painted(full);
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
  for (const kind of ['column', 'lineMarkers', 'pie', 'scatter', 'waterfall', 'treemap', 'radar'] as const) for (const [name, layout] of Object.entries(quickLayouts(newChart(kind)))) {
    const next = edited(newChart(kind), (document, selection) => setElements(document, selection, layout));
    expect([Boolean(next.title), next.legend?.position ?? false, Boolean(next.series[0]!.labels)], `${kind} ${name}`).toEqual([layout.title, layout.legend, Boolean(layout.labels)]);
    if (name !== 'complete' && name !== 'named') continue;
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

test('the newer kinds keep telling their branches and steps apart, whatever their style and colors', () => {
  const fills = (kind: 'treemap' | 'waterfall', ...commands: readonly ((document: unknown, selection: ChartSelection) => Edit<ChartSelection>)[]): Set<string> => {
    const scene = JSON.stringify(painted(commands.reduce((now, command) => edited(now, command), newChart(kind))).scene);
    return new Set([...scene.matchAll(/"fill":\{"type":"solid","color":(\[[^\]]*\])/g)].map(([, color]) => color!));
  };
  for (const kind of ['treemap', 'waterfall'] as const) {
    const plain = fills(kind).size;
    expect(plain, kind).toBeGreaterThan(3);
    for (const style of Object.keys(CHART_STYLES)) expect(fills(kind, (document, selection) => setStyle(document, selection, style)).size, `${kind} ${style}`).toBeGreaterThan(3);
    for (const name of Object.keys(CHART_COLORS)) expect(fills(kind, (document, selection) => setColors(document, selection, name)).size, `${kind} ${name}`).toBeGreaterThan(3);
  }
  const colored = edited(newChart('treemap'), (document, selection) => setColors(document, selection, 'accent3Light'));
  expect(colored.styleSheet).toMatchObject({ colors: [{ theme: 'accent3' }], method: 'withinLinearReversed' });
  // The first branch has two groups' numbers after it; rows that come before it change them.
  const red2 = edited(newChart('treemap'), (document, selection) => setColor(document, selection, red), { element: 'series', series: 0, point: 0 });
  expect(Object.keys(red2.series[0]!.points!).map(Number)).toEqual([0, 1, 2, 3]);
  const moved = edited(red2, (document, selection) => moveCategories(document, selection, 0, 3, 3));
  expect(Object.keys(moved.series[0]!.points!)).toHaveLength(4);
});

test('on a dark background, lines between and around are light', () => {
  const next = edited(edited(newChart('lineMarkers'), (document, selection) => setElements(document, selection, { dropLines: true, highLowLines: true, upDownBars: true, errorBars: true })), (document, selection) => setStyle(document, selection, 'dark'));
  const [plot] = next.plots, light = { width: 0.75, fill: { type: 'solid', color: { theme: 'bg1', changes: [['lumMod', 0.95]] } } };
  for (const look of [plot!.dropLines, plot!.highLowLines, plot!.upDownBars!.up, plot!.upDownBars!.down, next.series[0]!.errorBars![0]]) expect(look!.line).toMatchObject(light);
  expect(edited(newChart('boxWhisker'), (document, selection) => setStyle(document, selection, 'dark')).series[0]!.line).toMatchObject(light);
});

test('a color for each point, or one for all', () => {
  const single = edited(chart(), (document, selection) => removeSeries(document, selection, [1, 2]));
  const many = edited(single, (document, selection) => setPlot(document, selection, { varyColors: true }));
  expect(new Set(Object.values(many.series[0]!.points!).map(({ fill }) => JSON.stringify(fill))).size).toBe(many.series[0]!.values!.values.length);
  expect(edited(many, (document, selection) => setPlot(document, selection, { varyColors: false })).series[0]).toEqual(single.series[0]);
  const pie = edited(newChart('pie'), (document, selection) => setPlot(document, selection, { varyColors: false }));
  expect(pie.series[0]).toMatchObject({ fill: { color: { theme: 'accent1' } } });
  expect(Object.values(pie.series[0]!.points ?? {}).some(({ fill }) => fill)).toBe(false);
});

test('the bands of a surface have colors', () => {
  const next = edited(newChart('contour'), (document, selection) => setColors(document, selection, [red, { rgb: '00FF00' }]));
  expect(JSON.stringify(painted(next).scene)).toContain('[0,255,0,1]');
});

test('one label says something else, and stops doing so', () => {
  const element = { element: 'label', series: 0, point: 1 } as const, said = edited(chart(), (document, selection) => setLabelText(document, selection, 'The most'), element);
  expect(plainText(said.series[0]!.labels!.points![1]!.text!)).toBe('The most');
  expect(JSON.stringify(painted(said).scene)).toContain('most');
  expect(edited(said, (document, selection) => setLabelText(document, selection, undefined), element).series[0]!.labels!.points![1]!.text).toBeUndefined();
  const cell = { formula: 'Sheet1!$F$2', values: ['From a cell'] };
  expect(edited(chart(), (document, selection) => setLabelText(document, selection, undefined, cell), element).series[0]!.labels!.points![1]!.source).toEqual(cell);
  const line = edited(chart(), (document, selection) => setTrendline(document, selection, {}), { element: 'series', series: 0 });
  const trend = { element: 'trendlineLabel', series: 0, index: 0 } as const, equation = edited(line, (document, selection) => setLabelText(document, selection, 'y = x'), trend);
  expect(equation.series[0]!.trendlines![0]).toMatchObject({ showEquation: true, label: { text: { blocks: [{ content: [{ text: 'y = x' }] }] } } });
  expect(edited(line, (document, selection) => setTrendline(document, selection, { format: '0.0' }), trend).series[0]!.trendlines![0]!.label).toEqual({ format: '0.0' });
});

test('a number format of labels is no longer that of the cells', () => {
  const linked: Chart = { ...chart(), series: chart().series.map((one) => ({ ...one, labels: { showValue: true, format: 'General', formatLinked: true } })) };
  expect(edited(linked, (document, selection) => setLabels(document, selection, { format: '0.0' })).series[0]!.labels).toEqual({ showValue: true, format: '0.0' });
});

test('whether values cross between categories is asked for with either axis', () => {
  for (const id of ['1', '2']) expect(edited(chart(), (document, selection) => setAxis(document, selection, id, { betweenCategories: false })).axes.map(({ betweenCategories }) => betweenCategories)).toEqual([undefined, false]);
});

test('one part is reset, and the others stay as they are', () => {
  const night = edited(edited(chart(), (document, selection) => setTitle(document, selection, 'Results')), (document, selection) => setStyle(document, selection, 'night'));
  const painted1 = edited(night, (document, selection) => setColor(document, selection, red), { element: 'series', series: 0, point: 1 });
  const again = edited(painted1, resetPart, { element: 'series', series: 0, point: 1 });
  expect([again.series[0]!.points?.[1]?.fill, again.area]).toEqual([undefined, night.area]);
  const title = edited(night, resetPart, { element: 'title' });
  expect([title.title!.font, title.axes[0]!.font]).toEqual([newChart('column', undefined, { title: 'x' }).title!.font, night.axes[0]!.font]);
});

test('shapes on a chart are put in, moved, sized and painted', () => {
  const size = { width: 400, height: 300 }, drawing = { type: 'shape', id: '1', geometry: { preset: 'rect' }, text: { blocks: [paragraph('Look')] } } as const;
  const document = documentOf(chart()), made = insertShape(document, at(), drawing, { x: 100, y: 60, width: 80, height: 30 }, size), one = chartAfter(document, made);
  expect([made.selection.element, one.shapes![0]!.from, one.shapes![0]!.to]).toEqual([{ element: 'shape', shape: 0 }, [0.25, 0.2], [0.45, 0.3]]);
  const element = made.selection.element!, place = { x: 100, y: 60, width: 80, height: 30 };
  const other = edited(edited(one, (now, selection) => placePart(now, selection, place, { x: 0, y: 30, width: 160, height: 30 }, size), element), (now, selection) => formatPart(now, selection, { fill: { type: 'solid', color: red }, font: { bold: true } }), element).shapes![0]!;
  expect([other.from, other.to]).toEqual([[0, 0.1], [0.4, 0.2]]);
  expect(other.drawing).toMatchObject({ fill: { color: red }, text: { blocks: [{ content: [{ text: 'Look', props: { bold: true } }] }] } });
  expect(edited(one, removePart, element).shapes).toBeUndefined();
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

test('what a data table does not show is not said in it, as after reading', () => {
  const made = edited(newChart('column'), (document, selection) => setDataTable(document, selection, { keys: false })), { dataTable } = made;
  expect([dataTable!.outline, 'keys' in dataTable!]).toEqual([true, false]);
  expect('outline' in edited(made, (document, selection) => setDataTable(document, selection, { outline: false, keys: true })).dataTable!).toBe(false);
});
