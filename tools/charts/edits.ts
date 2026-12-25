// Charts after editing, to look at: each is a new one with a few commands of src/core/chart/edit applied.
import { applyAll, type Edit } from '../../src/core/document/op.ts';
import type { ChartKind } from '../../src/core/chart/create.ts';
import {
  CHART_COLORS, CHART_STYLES, formatPart, newChart, quickLayouts, setAxis, setColors, setCrossing, setDataTable, setElements, setErrorBars, setKind, setLabels, setPlot, setSecondary, setSeries, setSeriesKind,
  insertShape, removeSeries, setLabelText, setStyle, setTitle, setTrendline, type ChartPart, type ChartSelection,
} from '../../src/core/chart/edit/index.ts';
import type { Chart } from '../../src/core/chart/model.ts';
import { paragraph } from '../../src/core/text/text.ts';
import { Package } from '../../src/core/package/opc.ts';
import type { FoundChart } from './find.ts';

type Command = (document: unknown, selection: ChartSelection) => Edit<ChartSelection>;

const EDITS: Record<string, readonly [ChartKind, ...(Command | readonly [ChartPart, Command])[]]> = {
  ...Object.fromEntries(Object.keys(CHART_STYLES).map((name) => [`style ${name}`, ['column', (document, selection) => setTitle(document, selection, 'Results'), (document, selection) => setStyle(document, selection, name)]])),
  'style dark, lines': ['lineMarkers', (document, selection) => setStyle(document, selection, 'dark')], 'style night, pie': ['pie', (document, selection) => setLabels(document, selection, { showPercent: true }), (document, selection) => setStyle(document, selection, 'night')],
  ...Object.fromEntries((['column', 'pie', 'treemap'] as const).flatMap((kind) => Object.entries(quickLayouts(newChart(kind))).map(([name, layout]) => [`${kind}, layout ${name}`, [kind, (document, selection) => setElements(document, selection, layout)]]))),
  ...Object.fromEntries((['treemap', 'sunburst', 'waterfall', 'boxWhisker', 'pareto', 'funnel', 'contour', 'surface', 'stockOpenHighLowClose', 'radarMarkers'] as const).flatMap((kind) => [
    [`${kind}, dark`, [kind, (document, selection) => setStyle(document, selection, 'dark')]], [`${kind}, colors`, [kind, (document, selection) => setColors(document, selection, 'accent2Dark')]],
  ])),
  'lines between, dark': ['lineMarkers', (document, selection) => setElements(document, selection, { dropLines: true, upDownBars: true, errorBars: true }), (document, selection) => setStyle(document, selection, 'dark')],
  'a color for each column': ['column', (document, selection) => removeSeries(document, selection, [1, 2]), (document, selection) => setPlot(document, selection, { varyColors: true })],
  'one color for all slices': ['pie', (document, selection) => setPlot(document, selection, { varyColors: false })],
  'bars among columns': ['column', (document, selection) => setSeriesKind(document, selection, 'bar', [2])],
  'columns among bars': ['bar', (document, selection) => setSeriesKind(document, selection, 'column', [2])],
  'pie among columns': ['column', (document, selection) => setSeriesKind(document, selection, 'pie', [2])],
  'radar among columns': ['column', (document, selection) => setSeriesKind(document, selection, 'radarMarkers', [2])],
  'columns in a pie': ['column', (document, selection) => setKind(document, selection, 'pie'), (document, selection) => setSeriesKind(document, selection, 'column', [1, 2])],
  'a shape': ['column', (document, selection) => insertShape(document, selection, { type: 'shape', id: '1', geometry: { preset: 'ellipse' }, fill: { type: 'solid', color: { rgb: 'FFEE88' } }, text: { blocks: [paragraph('Look here')] } }, { x: 60, y: 30, width: 100, height: 50 }, { width: 360, height: 216 })],
  'a label with a text': ['column', [{ element: 'label', series: 0, point: 1 }, (document, selection) => setLabelText(document, selection, 'The most')]],
  ...Object.fromEntries(['colorful2', 'accent1Dark', 'accent2Light', 'gray'].filter((name) => CHART_COLORS[name]).map((name) => [`colors ${name}`, ['pie', (document, selection) => setColors(document, selection, name)]])),
  'column to line': ['column', (document, selection) => setKind(document, selection, 'lineMarkers')], 'column to pie': ['column', (document, selection) => setKind(document, selection, 'pie')],
  'pie to bar': ['pie', (document, selection) => setKind(document, selection, 'bar')], 'column to 3-D': ['column', (document, selection) => setKind(document, selection, 'column3DStacked')],
  'line for one series': ['column', (document, selection) => setSeriesKind(document, selection, 'lineMarkers', [2])],
  'second axis': ['column', (document, selection) => setSeriesKind(document, selection, 'line', [2]), (document, selection) => setSecondary(document, selection, true, [2])],
  'scatter among columns': ['column', (document, selection) => setSeriesKind(document, selection, 'scatter', [1])],
  'area among columns': ['column', (document, selection) => setSeriesKind(document, selection, 'area', [0])],
  'log, reversed': ['column', (document, selection) => setAxis(document, selection, '2', { logBase: 10, format: '0.0', formatLinked: false }), (document, selection) => setAxis(document, selection, '1', { reversed: true })],
  'crossing at 3': ['column', (document, selection) => setCrossing(document, selection, '2', 3)],
  'trendline, errors': ['column', [{ element: 'series', series: 0 }, (document, selection) => setTrendline(document, selection, { showEquation: true })], [{ element: 'series', series: 1 }, (document, selection) => setErrorBars(document, selection, {})]],
  'data table': ['column', (document, selection) => setDataTable(document, selection, {})],
  'gaps': ['column', (document, selection) => setPlot(document, selection, { gapWidth: 20, overlap: 40 })],
  'one point': ['column', [{ element: 'series', series: 0, point: 1 }, (document, selection) => formatPart(document, selection, { fill: { type: 'solid', color: { rgb: 'FF0000' } } })], [{ element: 'series', series: 0, point: 1 }, (document, selection) => setLabels(document, selection, {})]],
  'a slice drawn out': ['pie', [{ element: 'series', series: 0, point: 0 }, (document, selection) => setSeries(document, selection, { explosion: 20 })]],
  'large letters': ['column', (document, selection) => setTitle(document, selection, 'Results'), (document, selection) => formatPart(document, selection, { font: { size: 14, bold: true } })],
};

export const edits = (): FoundChart[] => Object.entries(EDITS).map(([part, [kind, ...commands]]) => {
  let document: { shapes: { type: string; chart: Chart }[] } = { shapes: [{ type: 'chart', chart: newChart(kind) }] };
  for (const command of commands) {
    const [element, run] = typeof command === 'function' ? [undefined, command] : command;
    document = applyAll(document, run(document, { path: ['shapes', 0], ...(element && { element }) }).ops);
  }
  return { part, chart: document.shapes[0]!.chart, width: 360, height: 216, theme: undefined, themePart: undefined, media: {}, source: new Package(), transparent: false };
});
