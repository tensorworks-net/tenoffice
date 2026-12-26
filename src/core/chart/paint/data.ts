// The numbers of a chart as they are drawn: where each point goes, what it stands on, what stands for missing ones.
import type { Axis, Chart, ChartData, DataValue, Plot, PlotType, Series } from '../model.ts';
import { isDay } from '../scale.ts';
import { isDrawn, isNewer } from './elements.ts';
import { newerView } from './newer.ts';
import { GENERAL, isDate, numberText } from './number.ts';
import type { ChartEnvironment } from './environment.ts';
import { asNumber, type Box } from './statistics.ts';

export interface PointView {
  readonly index: number;                  // in the series
  readonly at: number;                     // along the axis of categories: their place from 0, a date, or an x
  readonly value: number;
  readonly from: number;                   // on the axis of values. Stacked points stand on the ones before
  readonly to: number;
  readonly size?: number;                  // of a bubble
  readonly joined: boolean;                // to the point before it in the list: nothing is missing between them
}

export interface SeriesView {
  readonly series: Series;
  readonly index: number;                  // in the chart's list
  readonly points: readonly PointView[];
  readonly plot: PlotView;
  readonly boxes?: readonly (Box | undefined)[]; // of box plots, by category
}

export interface PlotView {
  readonly plot: Plot;
  readonly series: readonly SeriesView[];
  readonly categories: Categories;
  readonly categoryAxis?: Axis;            // or x
  readonly valueAxis?: Axis;
  readonly depthAxis?: Axis;
}

export interface Categories {
  readonly count: number;
  readonly data?: ChartData;
  readonly dates?: readonly number[];      // on an axis of dates
}

const XY: ReadonlySet<PlotType> = new Set<PlotType>(['scatter', 'bubble']);
export const isXY = ({ type }: Plot): boolean => XY.has(type);
export const isStackedPlot = ({ type, grouping }: Plot): boolean => (type === 'bar' || type === 'line' || type === 'area') && (grouping === 'stacked' || grouping === 'percentStacked');
export const isPercent = ({ type, grouping }: Plot): boolean => (type === 'bar' || type === 'line' || type === 'area') && grouping === 'percentStacked';

// Whose points have two ends, and do not stand on the axis.
const FLOATING: ReadonlySet<PlotType> = new Set<PlotType>(['waterfall', 'funnel', 'boxWhisker']);
export const isFloating = (plot: Plot): boolean => isStackedPlot(plot) || FLOATING.has(plot.type);

export function plotViews(chart: Chart): PlotView[] {
  const find = (id: string | undefined): Axis | undefined => chart.axes.find((one) => one.id === id);
  // Without second axes of their own, plots that ask for them use the first ones.
  const [main] = chart.plots, axis = (plot: Plot, i: number): Axis | undefined => {
    const own = find(plot.axes?.[i]), first = find(main?.axes?.[i]);
    return own?.hidden && first && first.type === own.type && !plot.horizontal === !main?.horizontal ? first : own;
  };
  return chart.plots.map((plot) => {
    const shown = chart.series.map((series, index) => ({ series, index })).filter(({ series }) => series.plot === plot.id && isDrawn(series, chart));
    if (isNewer(plot)) return newerView(chart, plot, shown);
    const [categoryAxis, valueAxis, depthAxis] = [0, 1, 2].map((i) => axis(plot, i));
    const categories = categoriesOf(shown.map(({ series }) => series), categoryAxis);
    const view = { plot, categories, ...(categoryAxis && { categoryAxis }), ...(valueAxis && { valueAxis }), ...(depthAxis && { depthAxis }) };
    const own: SeriesView[] = [], whole: PlotView = { ...view, series: own };
    const points = isStackedPlot(plot) ? stacked(chart, plot, shown.map(({ series }) => series), categories) : shown.map(({ series }) => pointsOf(chart, plot, series, categories));
    shown.forEach(({ series, index }, i) => own.push({ series, index, points: thinned(points[i]!, isXY(plot)), plot: whole }));
    return whole;
  });
}

// More points than any screen or printer has room for beside each other: of those that share a place only the lowest and the
// highest are drawn, and of an x and y that is there again and again only one.
const MOST = 32_768, PLACES = 8_192;
function thinned(points: readonly PointView[], isXY: boolean): readonly PointView[] {
  if (points.length <= MOST) return points;
  const kept: PointView[] = [];
  let joined = true;                       // since the last one that is kept
  const keep = (point: PointView): void => { kept.push(point.joined === joined ? point : { ...point, joined }); joined = true; };
  if (isXY) {
    for (const [i, point] of points.entries()) {
      joined &&= point.joined;
      const before = points[i - 1];
      if (!before || before.at !== point.at || before.to !== point.to || before.size !== point.size) keep(point);
    }
    return kept;
  }
  for (let start = 0; start < points.length;) {
    const end = Math.ceil((Math.floor((start * PLACES) / points.length) + 1) * points.length / PLACES);
    let lowest = start, highest = start;
    for (let i = start; i < end; i++) {
      if (points[i]!.to < points[lowest]!.to) lowest = i;
      if (points[i]!.to > points[highest]!.to) highest = i;
    }
    for (let i = start; i < end; i++) {
      joined &&= points[i]!.joined;
      if (i === lowest || i === highest) keep(points[i]!);
    }
    start = end;
  }
  return kept;
}

const isMissing = (value: DataValue | undefined): boolean => value === null || value === undefined;

// Those of the first series that has any. Dates are used as such only where all are days of the calendar.
function categoriesOf(series: readonly Series[], axis: Axis | undefined): Categories {
  const data = series.find(({ categories }) => categories?.values.length)?.categories;
  const count = Math.max(0, ...series.map(({ values, categories }) => Math.max(values?.values.length ?? 0, categories?.values.length ?? 0)));
  const dates = axis?.type === 'date' && data?.values.some((value) => typeof value === 'number') && data.values.every((value) => typeof value !== 'string' && isDay(asNumber(value)))
    ? Array.from({ length: count }, (_, i) => (isMissing(data.values[i]) && series.every(({ values }) => isMissing(values?.values[i])) ? NaN : asNumber(data.values[i]))) : undefined; // a row without anything has no place among dates
  return { count, ...(data && { data }), ...(dates && { dates }) };
}

type Missing = 'gap' | 'zero' | 'span';

// An error is not drawn and does not interrupt a line, unless the chart takes it for an empty cell.
function missingAs({ blanks = 'zero', blankErrors }: Chart, { type }: Plot, value: DataValue | undefined): Missing | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return undefined;
  if (typeof value === 'string' && !(value === '#N/A' && blankErrors)) return value === '#N/A' ? 'span' : 'zero';
  if (type === 'area' && blanks === 'gap') return 'zero';
  return type === 'bar' && blanks === 'span' ? 'gap' : blanks;
}

function pointsOf(chart: Chart, plot: Plot, { values, categories, sizes }: Series, { dates }: Categories): PointView[] {
  const xs = isXY(plot) ? xValues(categories, values?.values.length ?? 0) : dates;
  const points: PointView[] = [];
  let joined = false;
  for (const [index, given] of (values?.values ?? []).entries()) {
    const missing = missingAs(chart, plot, given);
    if (missing === 'span' || Number.isNaN(xs?.[index])) continue;
    if (missing === 'gap') { joined = false; continue; }
    const value = asNumber(given), size = sizes ? asNumber(sizes.values[index]) : undefined;
    points.push({ index, at: xs?.[index] ?? index, value, from: 0, to: value, joined, ...(size !== undefined && { size }) });
    joined = true;
  }
  return dates && !isXY(plot) ? byDate(points) : points;
}

const byDate = (points: readonly PointView[]): PointView[] => points.toSorted((a, b) => a.at - b.at);

// The x of a scatter plot. Texts are no numbers, and one of them is enough for all to be counted 1, 2, 3 instead.
function xValues(data: ChartData | undefined, count: number): number[] {
  const usable = data?.values.some((value) => typeof value === 'number') && !data.values.some((value) => typeof value === 'string');
  return Array.from({ length: count }, (_, i) => (usable ? asNumber(data!.values[i]) : i + 1));
}

// Bars pile up what is above zero and what is below it apart, lines and areas all together.
function stacked(chart: Chart, plot: Plot, all: readonly Series[], { count, dates }: Categories): PointView[][] {
  const up = new Float64Array(count), down = plot.type === 'bar' ? new Float64Array(count) : up;
  const totals = new Float64Array(count);
  if (isPercent(plot)) for (const { values } of all) values?.values.forEach((value, i) => { totals[i]! += Math.abs(asNumber(value)); });
  return all.map(({ values }) => {
    const points: PointView[] = [];
    let joined = false;
    for (let index = 0; index < (values?.values.length ?? 0); index++) {
      const given = values!.values[index], value = asNumber(given), missing = missingAs(chart, plot, given);
      const pile = value < 0 ? down : up, from = pile[index]!;
      const share = isPercent(plot) ? (totals[index] ? value / totals[index]! : 0) : value;
      pile[index] = from + share;
      if (missing === 'gap') joined = false;
      if (missing === 'gap' || missing === 'span' || Number.isNaN(dates?.[index])) continue;
      points.push({ index, at: dates?.[index] ?? index, value, from, to: from + share, joined });
      joined = true;
    }
    return dates ? byDate(points) : points;
  });
}

// ---- text ----

type Formatter = Pick<ChartEnvironment, 'formatNumber'>;

export function valueText(data: ChartData | undefined, index: number, format: string | undefined, environment: Formatter, date1904?: boolean): string {
  const value = data?.values[index];
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : numberText(value, format ?? data!.formats?.[index] ?? data!.format, environment, date1904);
}

// A name from cells that are empty is one: only series that were given none are numbered.
export const nameOf = ({ name, index }: Series): string => (name?.values.length ? name.values.filter((value) => value !== null).join(' ') : `Series${index + 1}`);

// The name of a category, and before it those of the groups it is in.
export function categoryText(categories: Categories, index: number, axis: Axis | undefined, environment: Formatter, date1904?: boolean): string {
  const groups = (categories.data?.levels ?? []).toReversed().map((level) => {
    let first = index;
    while (first > 0 && (level[first] ?? null) === null) first--; // named where they begin
    return level[first] ?? '';
  });
  return [...groups, innerCategoryText(categories, index, axis, environment, date1904)].filter((name) => name !== '').join(' ');
}

export function innerCategoryText({ data }: Categories, index: number, axis: Axis | undefined, environment: Formatter, date1904?: boolean): string {
  if (!data) return String(index + 1);
  const format = axis?.formatLinked || !axis?.format || axis.format === GENERAL ? undefined : axis.format;
  return valueText(data, index, format, environment, date1904);
}

export const hasDates = ({ format }: ChartData): boolean => format !== undefined && isDate(format);
