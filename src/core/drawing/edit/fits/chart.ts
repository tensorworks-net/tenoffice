// Charts, as schemas (core/document/schema.ts).
import { each, either, flag, later, list, must, named, nothing, numbered, numberIn, one, shape, text, tuple, partly, type Props, type Schema } from '../../../document/schema.ts';
import type {
  Axis, BarShape, Bins, Chart, ChartData, ChartLook, ChartShape, ChartTitle, ChartWorkbook, DataLabel, DataLabels, DataPoint, DataTable, DataValue, DisplayUnits, ErrorBars, LabelLook, LabelPosition, Legend, LegendEntry,
  ManualLayout, Marker, PictureOptions, Plot, PlotArea, Regions, Series, Side, StyleSheet, TextLook, TickMark, TimeUnit, Trendline, UpDownBars, View3D, Wall,
} from '../../../chart/model.ts';
import { drawing } from './drawing.ts';
import { changes, color, LOOK, style } from './look.ts';
import { body, character, paragraph, plain } from './text.ts';
import { colorMap, THEME } from './theme.ts';
import { count, level, markup, number } from './values.ts';

const NUMBER = must(number), TEXT = must(text), extra = named(markup), any = numberIn(-Number.MAX_VALUE, Number.MAX_VALUE), names = list(text);

// ---- data and looks ----

const value: Schema<DataValue> = either(any, text, nothing), values = list(value);
const data = shape<ChartData>({ formula: text, values: must(values), levels: list(values), format: text, formats: numbered(text), byRow: flag, extra });

const { style: _, ...PLAIN } = LOOK;
const LOOKS: Props<ChartLook> = { ...PLAIN, extra }, looks = shape(LOOKS), LETTERS: Props<TextLook> = { font: character, paragraph, body };
const layout = shape<ManualLayout>({ x: number, y: number, width: number, height: number, xEdge: flag, yEdge: flag, rightEdge: flag, bottomEdge: flag, inner: flag });
const picture = shape<PictureOptions>({ format: one('stretch', 'stack', 'stackScale'), unit: number, front: flag, sides: flag, end: flag });
const wall = shape<Wall>({ ...LOOKS, thickness: number, picture });
const sheet = shape<StyleSheet>({
  looks: must(named(shape<StyleSheet['looks'][string]>({ ...LOOKS, ...LETTERS, style }))), colors: must(list(color)), variations: must(list(changes)),
  method: one('withinLinear', 'acrossLinear', 'withinLinearReversed', 'acrossLinearReversed'),
});

// ---- titles, labels, the legend ----

const side = one<Side>('left', 'right', 'top', 'bottom'), align = one('start', 'center', 'end');
const title = shape<ChartTitle>({ ...LOOKS, ...LETTERS, text: plain, source: data, layout, overlay: flag, format: text, formatLinked: flag, side, align });
const LABEL: Props<LabelLook> = {
  ...LOOKS, ...LETTERS, hidden: flag, showValue: flag, showCategory: flag, showSeries: flag, showPercent: flag, showSize: flag, showLegendKey: flag, showRange: flag, separator: text, format: text, formatLinked: flag,
  position: one<LabelPosition>('bestFit', 'bottom', 'center', 'insideBase', 'insideEnd', 'left', 'outsideEnd', 'right', 'top'),
};
const labels = shape<DataLabels>({ ...LABEL, points: numbered(shape<DataLabel>({ ...LABEL, layout, text: plain, source: data })), leaderLines: either(looks, one(false)), range: data });
const legend = shape<Legend>({
  ...LOOKS, ...LETTERS, position: one<Side | 'topRight'>('left', 'right', 'top', 'bottom', 'topRight'), align, overlay: flag, layout, entries: numbered(shape<LegendEntry>({ ...LETTERS, hidden: flag, extra })),
});

// ---- plots and series ----

const bar = one<BarShape>('box', 'cylinder', 'cone', 'coneToMax', 'pyramid', 'pyramidToMax');
const plot = shape<Plot>({
  id: TEXT, axes: names, threeD: flag, grouping: one('standard', 'clustered', 'stacked', 'percentStacked'), varyColors: flag, labels, horizontal: flag, gapWidth: number, overlap: number, gapDepth: number, shape: bar, seriesLines: looks,
  type: must(one(
    'bar', 'line', 'area', 'pie', 'doughnut', 'ofPie', 'scatter', 'bubble', 'radar', 'stock', 'surface', 'waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map',
  )),
  dropLines: looks, highLowLines: looks, upDownBars: shape<UpDownBars>({ gapWidth: number, up: looks, down: looks }), markers: flag, smooth: flag, radarStyle: one('standard', 'marker', 'filled'),
  scatterStyle: one('none', 'line', 'lineMarker', 'marker', 'smooth', 'smoothMarker'), firstAngle: number, counterclockwise: flag, holeSize: number, second: one('pie', 'bar'), secondSize: number,
  splitBy: one('auto', 'position', 'value', 'percent', 'custom'), splitAt: any, splitPoints: list(count), bubbleScale: number, bubble3D: flag, negativeBubbles: flag, sizeRepresents: one('area', 'width'), wireframe: flag,
  bands: numbered(looks), extra,
});
const marker = shape<Marker>({ ...LOOKS, symbol: one('none', 'auto', 'circle', 'dash', 'diamond', 'dot', 'picture', 'plus', 'square', 'star', 'triangle', 'x'), size: number });
const POINT: Props<DataPoint> = { ...LOOKS, marker, explosion: number, invertIfNegative: flag, invertedColor: color, bubble3D: flag, picture };
const trendline = shape<Trendline>({
  ...LOOKS, type: must(one('linear', 'exponential', 'logarithmic', 'polynomial', 'power', 'movingAverage')), name: text, order: level, period: count, forward: number, backward: number, intercept: any, showEquation: flag, showRSquared: flag,
  label: title,
});
const errorBars = shape<ErrorBars>({
  ...LOOKS, direction: one('x', 'y'), type: must(one('both', 'plus', 'minus')), amount: must(one('fixed', 'percentage', 'deviation', 'error', 'custom')), value: any, plus: data, minus: data, noEndCap: flag,
});
const limit = either(any, one('auto'));
type Shade = NonNullable<Regions['colors']>[number];
const regions = shape<Regions>({
  entities: data, colorNames: data, labels: one('none', 'bestFit', 'all'), extra: text,
  colors: list(shape<Shade>({ color, at: either(one('extreme'), shape<{ readonly number: number }>({ number: must(any) }), shape<{ readonly percent: number }>({ percent: NUMBER })) })),
});
const series = shape<Series>({
  ...POINT, plot: TEXT, index: must(count), name: data, categories: data, values: data, sizes: data, hidden: flag, points: numbered(shape(POINT)), labels, trendlines: list(trendline), errorBars: list(errorBars), smooth: flag, shape: bar,
  id: text, owner: count, axes: names, parentLabels: one('none', 'banner', 'overlapping'), connectorLines: flag, subtotals: list(count), aggregate: flag, regions, quartiles: one('inclusive', 'exclusive'), meanLine: flag, meanMarker: flag,
  innerPoints: flag, outliers: flag, bins: shape<Bins>({ size: any, count, underflow: limit, overflow: limit, closed: one('left', 'right') }),
});

// ---- axes ----

const ticks = one<TickMark>('none', 'inside', 'outside', 'cross'), time = one<TimeUnit>('days', 'months', 'years');
const units = shape<DisplayUnits>({
  unit: must(either(any, one('hundreds', 'thousands', 'tenThousands', 'hundredThousands', 'millions', 'tenMillions', 'hundredMillions', 'billions', 'trillions', 'percentage'))), label: title,
});
const axis = shape<Axis>({
  ...LOOKS, ...LETTERS, id: TEXT, type: must(one('category', 'date', 'value', 'series')), position: side, hidden: flag, crosses: text, crossesAt: either(one('auto', 'min', 'max'), any), min: any, max: any, logBase: number, reversed: flag,
  majorUnit: any, minorUnit: any, majorGridlines: looks, minorGridlines: looks, majorTicks: ticks, minorTicks: ticks, labels: one('nextTo', 'low', 'high', 'none'), format: text, formatLinked: flag, title, displayUnits: units,
  betweenCategories: flag, auto: flag, labelAlign: one('center', 'left', 'right'), labelOffset: number, labelEvery: number, tickEvery: number, singleLevel: flag, baseTimeUnit: time, majorTimeUnit: time, minorTimeUnit: time, gapWidth: number,
});

// ---- all of it ----

const at = tuple(number, number);
export const chart = shape<Chart>({
  ...LETTERS, plots: must(list(plot)), series: must(list(series)), axes: must(list(axis)), area: looks, plotArea: shape<PlotArea>({ ...LOOKS, layout }), title, noAutoTitle: flag, legend,
  dataTable: shape<DataTable>({ ...LOOKS, ...LETTERS, horizontalBorder: flag, verticalBorder: flag, outline: flag, keys: flag }), floor: wall, sideWall: wall, backWall: wall, blanks: one('gap', 'zero', 'span'), blankErrors: flag,
  view: shape<View3D>({ rotationX: number, rotationY: number, rightAngles: flag, perspective: number, height: number, depth: number }), visibleOnly: flag, hiddenCategories: list(count), labelsOverMax: flag, style: count,
  roundedCorners: flag, date1904: flag, language: text, colorMap, workbook: shape<ChartWorkbook>({ media: text, url: text, autoUpdate: flag, edited: flag, dropped: names }), theme: partly(THEME),
  shapes: list(shape<ChartShape>({ from: must(at), to: at, size: at, drawing: must(later(() => drawing)) })), parts: shape<NonNullable<Chart['parts']>>({ style: text, colors: text }), styleSheet: sheet,
  pivot: shape<NonNullable<Chart['pivot']>>({ name: TEXT, format: must(count), extra: markup }), extra,
});
