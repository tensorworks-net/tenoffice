// For tests: a document that is only a chart, and every command there is on charts, each with what it takes chosen at random.
import type { Dice } from '../../../../test/dice.ts';
import { pick } from '../../../../test/dice.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { paragraph } from '../../text/text.ts';
import { CHART_KINDS, type ChartKind } from '../create.ts';
import type { Chart, DataValue } from '../model.ts';
import { tableOf } from '../table.ts';
import type { ChartPart, ChartSelection } from './context.ts';
import * as charts from './index.ts';

export interface ChartDocument {
  readonly shapes: readonly { readonly type: 'chart'; readonly id: string; readonly chart: Chart }[];
}

export const documentOf = (chart: Chart): ChartDocument => ({ shapes: [{ type: 'chart', id: '1', chart }] });
export const at = (element?: ChartPart): ChartSelection => ({ path: ['shapes', 0], ...(element && { element }) });
export const chartAfter = (document: ChartDocument, { ops }: Edit<unknown>): Chart => applyAll(document, ops).shapes[0]!.chart;

type Command = (document: unknown, selection: ChartSelection) => Edit<ChartSelection>;

// The chart after a command on it.
export const edited = (chart: Chart, command: Command, element?: ChartPart): Chart => {
  const document = documentOf(chart);
  return chartAfter(document, command(document, at(element)));
};

// ---- at random ----

const KINDS = Object.keys(CHART_KINDS) as ChartKind[], WORDS = ['one', 'two words', 'ox', '', 'a longer text that may have to wrap', 'Ünïcode 😀', '#N/A', "it's"];
const COLORS = [{ rgb: 'FF0000' }, { theme: 'accent4' }, { theme: 'accent1', changes: [['lumMod', 0.5]] }] as const;
const yes = (roll: Dice): boolean => roll(2) === 0;
const some = <T>(roll: Dice, value: T): T | null => (roll(4) ? value : null);
const value = (roll: Dice): DataValue => pick(roll, [null, roll(100), roll(1000) / 10, -roll(50), roll(3), pick(roll, WORDS)]);
const numbers = (roll: Dice): { values: DataValue[] } => ({ values: Array.from({ length: roll(7) }, () => (roll(8) ? roll(100) : null)) });

export function randomPart(chart: Chart, roll: Dice): ChartPart | undefined {
  const { series, axes, plots, shapes = [] } = chart, count = series.length, index = roll(Math.max(count, 1)), own = series[index];
  const axis = axes.length ? pick(roll, axes).id : undefined, plot = plots.length ? pick(roll, plots).id : undefined;
  return pick<ChartPart | undefined>(roll, [
    undefined, { element: 'chart' }, { element: 'plotArea' }, { element: 'title' }, { element: 'legend' }, { element: 'dataTable' }, { element: 'legendEntry', entry: roll(5) },
    ...(axis === undefined ? [] : (['axis', 'axisTitle', 'axisUnits', 'majorGridlines', 'minorGridlines'] as const).map((element) => ({ element, axis }))),
    ...(own ? [{ element: 'series', series: index }, { element: 'series', series: index }, { element: 'series', series: index, point: roll(5) }, { element: 'labels', series: index }, { element: 'label', series: index, point: roll(5) }] as const : []),
    ...(own?.trendlines?.length ? [{ element: 'trendline', series: index, index: roll(own.trendlines.length) }, { element: 'trendlineLabel', series: index, index: 0 }] as const : []),
    ...(own?.errorBars?.length ? [{ element: 'errorBars', series: index, index: roll(own.errorBars.length) }] as const : []),
    ...(plot === undefined ? [] : (['dropLines', 'highLowLines', 'upBars', 'downBars', 'seriesLines'] as const).map((element) => ({ element, plot }))),
    ...(shapes.length ? [{ element: 'shape', shape: roll(shapes.length) }] as const : []),
  ]);
}

const COMMANDS: Readonly<Record<string, (chart: Chart, roll: Dice) => Command>> = {
  setCells: (chart, roll) => (document, selection) => { const { rows, columns } = tableOf(chart); return charts.setCells(document, selection, roll(rows + 2), roll(columns.length + 1), Array.from({ length: 1 + roll(3) }, () => Array.from({ length: 1 + roll(3) }, () => value(roll)))); },
  insertCategories: (chart, roll) => (document, selection) => charts.insertCategories(document, selection, roll(tableOf(chart).rows + 1), 1 + roll(3)),
  removeCategories: (chart, roll) => (document, selection) => charts.removeCategories(document, selection, roll(tableOf(chart).rows + 1), 1 + roll(2)),
  moveCategories: (chart, roll) => (document, selection) => charts.moveCategories(document, selection, roll(tableOf(chart).rows + 1), 1 + roll(2), roll(6)),
  hideCategories: (chart, roll) => (document, selection) => charts.hideCategories(document, selection, [roll(tableOf(chart).rows + 1), roll(3)], roll(3) > 0),
  switchRowsAndColumns: () => charts.switchRowsAndColumns,
  addSeries: (chart, roll) => (document, selection) => charts.addSeries(document, selection, { name: { values: [pick(roll, WORDS)] }, values: numbers(roll) }, yes(roll) ? roll(chart.series.length + 1) : undefined),
  removeSeries: () => (document, selection) => charts.removeSeries(document, selection),
  moveSeries: (chart, roll) => (document, selection) => charts.moveSeries(document, selection, roll(chart.series.length + 1), 1 + roll(2), roll(chart.series.length + 1)),
  setSeriesData: (chart, roll) => (document, selection) => charts.setSeriesData(document, selection, roll(chart.series.length + 1), { values: numbers(roll), name: some(roll, { values: [pick(roll, WORDS)] }) }),
  setSource: (_, roll) => (document, selection) => charts.setSource(document, selection, { categories: numbers(roll), series: Array.from({ length: 1 + roll(4) }, () => ({ values: numbers(roll) })) }),
  hideSeries: (_, roll) => (document, selection) => charts.hideSeries(document, selection, yes(roll)),
  setKind: (_, roll) => (document, selection) => charts.setKind(document, selection, pick(roll, KINDS)),
  setSeriesKind: (_, roll) => (document, selection) => charts.setSeriesKind(document, selection, pick(roll, KINDS)),
  setSecondary: (_, roll) => (document, selection) => charts.setSecondary(document, selection, yes(roll)),
  formatPart: (_, roll) => (document, selection) => charts.formatPart(document, selection, pick(roll, [
    { fill: some(roll, { type: 'solid', color: pick(roll, COLORS) }) }, { line: some(roll, { width: roll(5), dash: some(roll, 'dash') }) }, { font: { size: 6 + roll(20), bold: some(roll, true) } }, { font: null },
    { marker: { symbol: 'square', size: 4 + roll(9) } }, { effects: { glow: some(roll, { radius: 3, color: pick(roll, COLORS) }) } }, { body: { rotation: roll(180) - 90 } },
  ])),
  setColor: (_, roll) => (document, selection) => charts.setColor(document, selection, pick(roll, COLORS)),
  removePart: () => charts.removePart,
  placePart: (_, roll) => (document, selection) => { const from = { x: roll(200), y: roll(100), width: 100, height: 40 }; return charts.placePart(document, selection, from, { ...from, x: roll(200), y: roll(100), width: 40 + roll(100) }, { width: 400, height: 300 }); },
  unplacePart: () => charts.unplacePart,
  setTitle: (_, roll) => (document, selection) => charts.setTitle(document, selection, pick(roll, [undefined, ...WORDS]), { overlay: some(roll, true) }),
  setAxis: (chart, roll) => (document, selection) => charts.setAxis(document, selection, chart.axes[roll(chart.axes.length + 1)]?.id ?? '', pick(roll, [
    { min: some(roll, roll(20)) }, { max: some(roll, roll(20)) }, { logBase: some(roll, roll(12)) }, { reversed: yes(roll) }, { hidden: yes(roll) }, { displayUnits: some(roll, 'thousands' as const) }, { majorUnit: some(roll, roll(5)) },
    { format: some(roll, '0.00') }, { betweenCategories: yes(roll) }, { labels: pick(roll, ['low', 'high', 'none', 'nextTo'] as const) }, { majorTicks: 'cross', minorTicks: 'inside' },
  ])),
  setCrossing: (chart, roll) => (document, selection) => charts.setCrossing(document, selection, chart.axes[roll(chart.axes.length + 1)]?.id ?? '', pick(roll, ['auto', 'min', 'max', roll(20)] as const)),
  setGridlines: (chart, roll) => (document, selection) => charts.setGridlines(document, selection, chart.axes[roll(chart.axes.length + 1)]?.id ?? '', { major: yes(roll), minor: yes(roll) }),
  setLegend: (_, roll) => (document, selection) => charts.setLegend(document, selection, some(roll, { position: pick(roll, ['left', 'right', 'top', 'bottom', 'topRight'] as const), overlay: some(roll, true) })),
  showEntry: (_, roll) => (document, selection) => charts.showEntry(document, selection, roll(6), yes(roll)),
  setDataTable: (_, roll) => (document, selection) => charts.setDataTable(document, selection, some(roll, { keys: yes(roll) })),
  setLabels: (_, roll) => (document, selection) => charts.setLabels(document, selection, some(roll, pick(roll, [{}, { showCategory: yes(roll) }, { showValue: yes(roll) }, { showPercent: true }, { position: pick(roll, ['center', 'outsideEnd', 'top', 'bestFit', 'left'] as const) }, { separator: '; ', format: '0.0' }]))),
  setTrendline: (_, roll) => (document, selection) => charts.setTrendline(document, selection, { type: pick(roll, ['linear', 'exponential', 'polynomial', 'movingAverage', 'power', 'logarithmic'] as const), forward: some(roll, roll(3)), showEquation: yes(roll) }),
  setErrorBars: (_, roll) => (document, selection) => charts.setErrorBars(document, selection, some(roll, { amount: pick(roll, ['fixed', 'percentage', 'deviation', 'error', 'custom'] as const), type: pick(roll, ['both', 'plus', 'minus'] as const) })),
  setPlot: (_, roll) => (document, selection) => charts.setPlot(document, selection, pick(roll, [{ gapWidth: roll(600) }, { overlap: roll(300) - 150 }, { firstAngle: roll(400) }, { holeSize: roll(100) }, { dropLines: yes(roll) }, { upDownBars: yes(roll) }, { seriesLines: yes(roll) }, { varyColors: yes(roll) }, { splitBy: 'position', splitAt: 2 }])),
  setSeries: (_, roll) => (document, selection) => charts.setSeries(document, selection, pick(roll, [{ smooth: yes(roll) }, { explosion: some(roll, roll(50)) }, { invertIfNegative: yes(roll) }, { subtotals: [0, 2] }, { bins: { count: 3 } }])),
  setChart: (_, roll) => (document, selection) => charts.setChart(document, selection, { blanks: some(roll, pick(roll, ['gap', 'zero', 'span'] as const)), roundedCorners: some(roll, true) }),
  setView: (_, roll) => (document, selection) => charts.setView(document, selection, { rotationX: roll(90), rotationY: some(roll, roll(360)) }),
  setElements: (chart, roll) => (document, selection) => charts.setElements(document, selection, pick(roll, [...Object.values(charts.quickLayouts(chart)), { errorBars: yes(roll), trendline: yes(roll) }, { dropLines: yes(roll), highLowLines: yes(roll), upDownBars: yes(roll) }])),
  resetPart: () => charts.resetPart,
  setLabelText: (_, roll) => (document, selection) => charts.setLabelText(document, selection, pick(roll, [undefined, ...WORDS])),
  insertShape: (_, roll) => (document, selection) => charts.insertShape(document, selection, { type: 'shape', id: '1', geometry: { preset: 'rect' }, fill: { type: 'solid', color: pick(roll, COLORS) }, text: { blocks: [paragraph(pick(roll, WORDS))] } }, { x: roll(200), y: roll(100), width: 20 + roll(100), height: 20 + roll(50) }, { width: 400, height: 300 }),
  setColors: (_, roll) => (document, selection) => charts.setColors(document, selection, pick(roll, Object.keys(charts.CHART_COLORS))),
  setStyle: (_, roll) => (document, selection) => charts.setStyle(document, selection, pick(roll, Object.keys(charts.CHART_STYLES))),
  resetLooks: () => charts.resetLooks,
};

export const randomChart = (roll: Dice): Chart => charts.newChart(pick(roll, KINDS));

// A command on the chart at a path. `wasThere`: the part that it was for.
export function randomChartEdit(document: unknown, path: ChartSelection['path'], roll: Dice): { readonly name: string; readonly edit: Edit<ChartSelection>; readonly wasThere: boolean } | undefined {
  const chart = charts.chartIn(document, { path });
  if (!chart) return undefined;
  const name = pick(roll, Object.keys(COMMANDS)), element = randomPart(chart, roll);
  return { name, wasThere: !element || charts.pathOf(chart, element) !== undefined, edit: COMMANDS[name]!(chart, roll)(document, { path, ...(element && { element }) }) };
}
