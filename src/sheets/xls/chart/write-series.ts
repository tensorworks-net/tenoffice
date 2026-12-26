// Series as records: the opposite of series.ts. Trend lines and error bars are written as series behind the others.
import type {
  ChartData, ChartLook, DataPoint, DataValue, ErrorBars, Legend, Marker, Plot, Series, Trendline,
} from '../../../core/chart/model.ts';
import type { Color } from '../../../core/color.ts';
import { C } from '../../../core/ole/chart/records.ts';
import { MARKER } from '../../../core/ole/chart/newer.ts';
import { AMOUNTS, CATEGORIES, NAME, SHAPES, SIZES, TRENDS, VALUES, WHOLE } from '../../../core/ole/chart/series.ts';
import type { AxisTarget } from './write-axes.ts';
import { colorOf, over, spelled, writeArea, writeLine, writeMarker, writeNode } from './write-looks.ts';
import { writeOwnLook, writeOwnText } from './write-newer.ts';
import { chartFont, writeAttached, writeName, writeSource, writeText } from './write-titles.ts';

export interface PlacedSeries {
  readonly series: Series;
  readonly plot: Plot;
  readonly group: number;                  // of the plot, in the file
  readonly at: number;
}

const NUMBERS = 1, TEXTS = 3, MOST_POINTS = 31_999, MOST_COLORED = 1000;
const ROUND: ReadonlySet<Plot['type']> = new Set(['pie', 'doughnut', 'ofPie']);
const DRAWN_AS_LINES: ReadonlySet<Plot['type']> = new Set(['line', 'scatter', 'radar', 'stock']);
export const isRound = ({ type }: Plot): boolean => ROUND.has(type);
const isLines = ({ type, radarStyle }: Plot): boolean => DRAWN_AS_LINES.has(type) && radarStyle !== 'filled';
const BLACK: Color = { rgb: '000000' };

const countOf = (data: ChartData | undefined): number => Math.min(MOST_POINTS, data?.values.length ?? 0);
const isText = (values: readonly DataValue[]): boolean => values.some((value) => typeof value === 'string');

function writeData(
  target: AxisTarget, { name, values, categories, sizes }: Partial<Pick<Series, 'name' | 'values' | 'categories' | 'sizes'>>,
  inside: () => void,
): void {
  const { records } = target;
  writeNode(records, C.Series, (out) =>
    out.u16(isText(categories?.values ?? []) ? TEXTS : NUMBERS).u16(NUMBERS).u16(countOf(categories)).u16(countOf(values))
      .u16(NUMBERS).u16(countOf(sizes)), () => {
    writeSource(target, NAME, name);
    writeName(target, String(name?.values.find((value) => value !== null) ?? ''));
    writeSource(target, VALUES, values);
    writeSource(target, CATEGORIES, categories);
    writeSource(target, SIZES, sizes);
    inside();
  });
}

// The look that a series or one of its points has, whether it says so or not.
interface Looks { readonly look: ChartLook; readonly marker?: Marker; readonly color: Color }

function hasMarkers({ type, markers, radarStyle, scatterStyle }: Plot): boolean {
  if (type === 'line') return markers ?? false;
  if (type === 'radar') return radarStyle === 'marker';
  return type === 'scatter' && scatterStyle !== 'line' && scatterStyle !== 'smooth' && scatterStyle !== 'none';
}

function looksOf({ automatic }: AxisTarget, plot: Plot, own: Series, point: DataPoint | undefined, color: Color): Looks {
  const lines = isLines(plot);
  const usual: ChartLook = lines ? { line: { ...automatic.line(0, 1).line, fill: { type: 'solid', color } } }
    : { fill: { type: 'solid', color }, ...spelledLine(automatic.filled(0, 1)) };
  const look = over(over(over(usual, unseen(plot)), own), point);
  const marker = point?.marker ?? own.marker
    ?? (lines ? (hasMarkers(plot) ? { symbol: 'auto' as const } : { symbol: 'none' as const }) : undefined);
  return { look, ...(marker && { marker }), color: (lines ? colorOf(look.line?.fill) : colorOf(look.fill)) ?? color };
}
// Plots whose lines are not drawn unless a series says so, which this format has no word for.
const unseen = ({ type, scatterStyle }: Plot): ChartLook =>
  (type === 'stock' || scatterStyle === 'marker' || scatterStyle === 'none' ? { line: { fill: { type: 'none' } } } : {});
const spelledLine = (look: Parameters<typeof spelled>[0]): ChartLook => {
  const { line } = spelled(look);
  return line ? { line } : {};
};

interface FormatParts extends Looks {
  readonly series: number;
  readonly index?: number;                 // of the series in the model, if another
  readonly order: number;
  readonly point?: number;
  readonly own: DataPoint & Pick<Series, 'smooth' | 'labels'>;
  readonly shape?: Plot['shape'];
  readonly automaticFill?: boolean;
}

function writeFormat(
  target: AxisTarget,
  { series, index = series, order, point = WHOLE, own, look, marker, color, shape, automaticFill = false }: FormatParts,
): void {
  const { records } = target, { explosion = 0, smooth, bubble3D, invertIfNegative, picture, labels } = own;
  writeNode(records, C.DataFormat, (out) => out.u16(point).u16(series).u16(order).u16(0), (start) => {
    if (shape) {
      const base = SHAPES.findIndex((shapes) => shapes.includes(shape));
      records.record(C.Chart3DBarShape, (out) => out.u8(Math.max(0, base)).u8(Math.max(0, SHAPES[base]?.indexOf(shape) ?? 0)));
    }
    writeLine(target, look.line);
    const rest = writeArea(target, look.fill, {
      ...(invertIfNegative && { inverts: true }), automatic: automaticFill, ...(picture && { picture }),
    });
    records.record(C.PieFormat, (out) => out.u16(Math.round(explosion)));
    if (smooth || bubble3D) records.record(C.SerFmt, (out) => out.u16((smooth ? 1 : 0) | (bubble3D ? 2 : 0)));
    rest();
    if (marker) writeMarker(target, marker, color, index, series);
    if (labels && !labels.hidden && point === WHOLE) writeAttached(target, labels);
    writeOwnLook(target, start, own);
    if (marker) writeOwnLook(target, start, marker, MARKER);
  });
}

export function writeSeries(
  target: AxisTarget, { series, plot, group, at }: PlacedSeries, count: number, legend: Legend | undefined,
): void {
  const { automatic, records } = target;
  const { points = {}, labels = plot.labels, smooth = plot.smooth ?? false, shape = plot.shape } = series;
  const given = { ...unseen(plot), ...series, smooth, ...(labels && { labels }) };
  const varies = plot.varyColors === true && (isRound(plot) || count === 1), known = countOf(series.values);
  writeData(target, series, () => {
    const whole = looksOf(target, plot, series, undefined, automatic.color(series.index, Math.max(count, series.index + 1)));
    writeFormat(target, {
      series: at, index: series.index, order: series.index, own: given, ...whole, ...(shape && { shape }),
      automaticFill: varies && !series.fill,
    });
    const colored = varies && !series.fill ? Math.min(known, MOST_COLORED) : 0;
    const last = Math.max(colored, ...Object.keys(points).map((point) => Number(point) + 1));
    for (let point = 0; point < Math.min(last, MOST_POINTS); point++) {
      const own = points[point];
      if (!own && point >= colored) continue;
      const looks = looksOf(target, plot, series, own, varies ? automatic.color(point, Math.max(known, point + 1)) : whole.color);
      writeFormat(target, {
        series: at, index: series.index, order: series.index, point, own: { ...(!series.line && unseen(plot)), ...own, explosion: own?.explosion ?? series.explosion ?? 0 },
        ...looks,
      });
    }
    records.record(C.SerToCrt, (out) => out.u16(group));
    // The legend lists the points of a series that has a color for each
    for (const entry of varies ? Object.keys(legend?.entries ?? {}).map(Number) : [at]) writeEntry(target, legend, entry, varies ? entry : WHOLE);
  });
}

// What is different about an entry of the legend: that it is not there, or its font.
function writeEntry(target: AxisTarget, legend: Legend | undefined, entry: number, number: number): void {
  const { hidden, font } = legend?.entries?.[entry] ?? {}, { records } = target;
  if (hidden) return records.record(C.LegendException, (out) => out.u16(number).u16(1));
  if (!font) return;
  const shown = chartFont(target, legend?.font, font);
  writeNode(records, C.LegendException, (out) => out.u16(number).u16(2), () => {
    writeText(target, { look: { font }, font: shown });
    writeOwnText(target, undefined, { font }, shown);
  });
}

// ---- trend lines and error bars ----

// `at` is the number of the first that is written, `parent` that of the series they belong to, and `entry` the place of the
// first trend line in the legend. Returns the data of each.
export function writeExtras(
  target: AxisTarget, { trendlines = [], errorBars = [] }: Series, parent: number, at: number, legend?: Legend, entry = 0,
): readonly Pick<Series, 'values' | 'categories'>[] {
  const written: Pick<Series, 'values' | 'categories'>[] = [];
  const extra = (data: Parameters<typeof writeData>[1], look: ChartLook, write: () => void): void => {
    const number = at + written.push(data) - 1;
    writeData(target, data, () => {
      writeFormat(target, {
        series: number, order: number, own: look, look: over(spelled(target.automatic.lines), look), marker: { symbol: 'none' },
        color: BLACK,
      });
      target.records.record(C.SerParent, (out) => out.u16(parent + 1));
      write();
    });
  };
  trendlines.forEach((line, i) => {
    extra({ ...(line.name !== undefined && { name: { values: [line.name] } }) }, line, () => {
      writeTrend(target, line);
      writeEntry(target, legend, entry + i, WHOLE);
    });
  });
  for (const bars of errorBars) for (const side of ['plus', 'minus'] as const) {
    if (bars.type === 'both' || bars.type === side) {
      const amounts = bars.amount === 'custom' ? bars[side] : undefined;
      extra({ ...(amounts && { [bars.direction === 'x' ? 'categories' : 'values']: amounts }) }, bars, () => writeBars(target, bars, side));
    }
  }
  return written;
}

const NO_NUMBER = [0, 0, 0, 0, 0, 0, 0xff, 0xff]; // a number that is none

function writeTrend(
  { records }: AxisTarget,
  { type, order = 2, period = 2, intercept, showEquation, showRSquared, forward = 0, backward = 0 }: Trendline,
): void {
  records.record(C.SerAuxTrend, (out) => {
    out.u8(type === 'linear' ? 0 : TRENDS.indexOf(type)).u8(type === 'linear' ? 1 : type === 'polynomial' ? order
      : type === 'movingAverage' ? period : 1);
    if (intercept === undefined) out.bytes(NO_NUMBER);
    else out.f64(intercept);
    out.u8(showEquation ? 1 : 0).u8(showRSquared ? 1 : 0).f64(forward).f64(backward);
  });
}

function writeBars(
  { records }: AxisTarget, { direction = 'y', amount, value = 0, noEndCap, plus, minus }: ErrorBars, side: 'plus' | 'minus',
): void {
  const count = countOf(side === 'plus' ? plus : minus);
  records.record(C.SerAuxErrBar,
    (out) => out.u8((direction === 'x' ? 1 : 3) + (side === 'plus' ? 0 : 1)).u8(AMOUNTS.indexOf(amount)).u8(noEndCap ? 0 : 1)
      .u8(1)
      .f64(value).u16(count));
}
