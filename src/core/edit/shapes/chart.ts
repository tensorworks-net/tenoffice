// What charts have to be like: core/chart/model.ts.
import type {
  Axis, Bins, Chart, ChartData, ChartLook, ChartShape, ChartTitle, ChartWorkbook, DataLabel, DataLabels, DataPoint, DataTable, DisplayUnits, ErrorBars, LabelFit, Legend, LegendEntry, ManualLayout, Marker,
  PictureOptions, Plot, PlotArea, Regions, Series, StyleSheet, TextLook, Trendline, UpDownBars, View3D, Wall,
} from '../../chart/model.ts';
import type { ColorChange } from '../../color.ts';
import type { Drawing, ShapeLook } from '../../drawing/model.ts';
import { BODY, COLOR_MAP, LOOK, PART_THEMED, STYLED, type Texts } from './drawing.ts';
import { between, either, ELEMENT, listOf, objectOf, only, recordOf, TEXT, WORD, XML, type Shape } from './shape.ts';
import { COLOR, COUNT, NUMBER } from './text.ts';

const EXTRA = recordOf(XML), PLAIN = { ...LOOK, extra: EXTRA }, SURFACE = objectOf<ChartLook>({}, PLAIN);
const AMOUNT = between(-Number.MAX_VALUE, Number.MAX_VALUE); // of money, or of atoms: no measure on paper
const VALUES = listOf<number | string | null>(either(AMOUNT, TEXT, only(null))), AUTOMATIC = either(AMOUNT, only('auto')), NAMES = listOf(TEXT), NUMBERS = listOf(NUMBER);
const byNumber = <T>(item: Shape<T>): Shape<Readonly<Record<number, T>>> => recordOf(item);

const DATA = objectOf<ChartData>({ values: VALUES }, { formula: TEXT, levels: listOf(VALUES), format: TEXT, formats: byNumber(TEXT), extra: EXTRA });
const LAYOUT = objectOf<ManualLayout>({}, { x: NUMBER, y: NUMBER, width: NUMBER, height: NUMBER });
const PICTURE = objectOf<PictureOptions>({}, { format: WORD, unit: NUMBER });
const WALL = objectOf<Wall>({}, { ...PLAIN, thickness: NUMBER, picture: PICTURE });
const PLOTS = only(
  'bar', 'line', 'area', 'pie', 'doughnut', 'ofPie', 'scatter', 'bubble', 'radar', 'stock', 'surface', 'waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map',
);
const TRENDS = only('linear', 'exponential', 'logarithmic', 'polynomial', 'power', 'movingAverage');
const MARKER = objectOf<Marker>({}, { ...PLAIN, symbol: WORD, shape: WORD, size: NUMBER });
const POINT = { ...PLAIN, marker: MARKER, explosion: NUMBER, invertedColor: COLOR, picture: PICTURE };

export const chartsOf = ({ characters, paragraphs, text }: Texts) => (drawings: Shape<Drawing>): Shape<Chart> => {
  const letters = { font: characters, paragraph: paragraphs, body: BODY }, labelled = { ...PLAIN, ...letters };
  const title = objectOf<ChartTitle>({}, { ...labelled, text, source: DATA, layout: LAYOUT, format: TEXT, side: WORD, align: WORD });
  const label = { ...labelled, separator: TEXT, format: TEXT, position: WORD };
  const labels = objectOf<DataLabels>({}, { ...label, points: byNumber(objectOf<DataLabel>({}, { ...label, layout: LAYOUT, text, source: DATA })), leaderLines: either(SURFACE, only(false)), range: DATA });
  const plot = objectOf<Plot>({ id: TEXT, type: PLOTS }, {
    axes: NAMES, grouping: WORD, labels, gapWidth: NUMBER, overlap: NUMBER, gapDepth: NUMBER, shape: WORD, seriesLines: SURFACE, dropLines: SURFACE, highLowLines: SURFACE,
    upDownBars: objectOf<UpDownBars>({}, { gapWidth: NUMBER, up: SURFACE, down: SURFACE }), scatterStyle: WORD, radarStyle: WORD, firstAngle: NUMBER, holeSize: NUMBER, second: WORD, secondSize: NUMBER,
    splitBy: WORD, splitAt: AMOUNT, splitPoints: NUMBERS, bubbleScale: NUMBER, sizeRepresents: WORD, bands: byNumber(SURFACE), extra: EXTRA,
  });
  const series = objectOf<Series>({ plot: TEXT, index: COUNT }, {
    ...POINT, name: DATA, categories: DATA, values: DATA, sizes: DATA, points: byNumber(objectOf<DataPoint>({}, POINT)), labels,
    trendlines: listOf(objectOf<Trendline>({ type: TRENDS }, { ...PLAIN, name: TEXT, order: COUNT, period: COUNT, forward: AMOUNT, backward: AMOUNT, intercept: AMOUNT, label: title })),
    errorBars: listOf(objectOf<ErrorBars>({ type: WORD, amount: WORD }, { ...PLAIN, direction: WORD, value: AMOUNT, plus: DATA, minus: DATA })),
    shape: WORD, id: TEXT, owner: NUMBER, axes: NAMES, parentLabels: WORD, subtotals: NUMBERS, quartiles: WORD, bins: objectOf<Bins>({}, { size: AMOUNT, count: COUNT, underflow: AUTOMATIC, overflow: AUTOMATIC, closed: WORD }),
    regions: objectOf<Regions>({}, {
      entities: DATA, colorNames: DATA, labels: WORD, extra: ELEMENT,
      colors: listOf(objectOf<Exclude<Regions['colors'], undefined>[number]>({}, { color: COLOR, at: either(WORD, recordOf(AMOUNT)) })),
    }),
  });
  const axis = objectOf<Axis>({ id: TEXT, type: only('category', 'date', 'value', 'series') }, {
    ...labelled, position: WORD, crosses: TEXT, crossesAt: either(AMOUNT, TEXT), min: AMOUNT, max: AMOUNT, logBase: AMOUNT, majorUnit: AMOUNT, minorUnit: AMOUNT, majorGridlines: SURFACE, minorGridlines: SURFACE,
    majorTicks: WORD, minorTicks: WORD, labels: WORD, format: TEXT, title, displayUnits: objectOf<DisplayUnits>({ unit: either(AMOUNT, WORD) }, { label: title }), labelAlign: WORD, labelOffset: NUMBER,
    labelEvery: COUNT, labelFit: objectOf<LabelFit>({}, { staggered: WORD }), tickEvery: COUNT, baseTimeUnit: WORD, majorTimeUnit: WORD, minorTimeUnit: WORD, gapWidth: NUMBER,
  });
  const pair = listOf(NUMBER);
  return objectOf<Chart>({ plots: listOf(plot), series: listOf(series), axes: listOf(axis) }, {
    ...letters, area: SURFACE, plotArea: objectOf<PlotArea>({}, { ...PLAIN, layout: LAYOUT }), title, floor: WALL, sideWall: WALL, backWall: WALL, blanks: WORD, hiddenCategories: NUMBERS, style: NUMBER, language: TEXT,
    legend: objectOf<Legend>({}, { ...labelled, position: WORD, align: WORD, layout: LAYOUT, entries: byNumber(objectOf<LegendEntry>({}, { ...letters, extra: EXTRA })) }),
    dataTable: objectOf<DataTable>({}, labelled), view: objectOf<View3D>({}, { rotationX: NUMBER, rotationY: NUMBER, perspective: NUMBER, height: NUMBER, depth: NUMBER }), colorMap: COLOR_MAP,
    workbook: objectOf<ChartWorkbook>({}, { media: TEXT, url: TEXT, dropped: NAMES }), shapes: listOf(objectOf<ChartShape>({ from: pair, drawing: drawings }, { to: pair, size: pair })), theme: PART_THEMED,
    parts: recordOf(TEXT), pivot: objectOf<Exclude<Chart['pivot'], undefined>>({ name: TEXT, format: NUMBER }, { extra: XML }), rules: only('libreOffice'), extra: EXTRA,
    styleSheet: objectOf<StyleSheet>({
      looks: recordOf(objectOf<ChartLook & TextLook & Pick<ShapeLook, 'style'>>({}, { ...STYLED, ...letters, extra: EXTRA })), colors: listOf(COLOR),
      variations: listOf(listOf(listOf(either(NUMBER, TEXT)))),
    }, { method: WORD }),
  });
};
