// The kinds of charts that Office 2016 added, as plots between axes: each is brought into bars and lines that start and
// end somewhere, with the numbers that Excel computes for them. (Treemaps and sunbursts are in hierarchy.ts.)
import type { Axis, Chart, ChartData, DataValue, ExtendedPlotType, Plot, PlotType, Series } from '../model.ts';
import { rangeOf } from '../scale.ts';
import type { Categories, PlotView, PointView, SeriesView } from './data.ts';
import { numberText } from './number.ts';
import { binName, binsOf, boxOf, numbersOf, type Box } from './statistics.ts';

const NEWER: ReadonlySet<PlotType> = new Set<PlotType>(['waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map'] satisfies ExtendedPlotType[]);
export const isNewer = ({ type }: Pick<Plot, 'type'>): boolean => NEWER.has(type);

interface Shown {
  readonly series: Series;
  readonly index: number;
}
type Points = readonly PointView[];
interface Derived {
  readonly series: Series;                 // with the computed numbers as its values
  readonly points: Points;
  readonly boxes?: readonly (Box | undefined)[];
}
interface Kind {
  readonly gapWidth: number;               // of the width of a category's bars together, if the axis does not say
  readonly overlap?: number;
  derive(series: Series, chart: Chart): Derived;
}

const asNumber = (value: DataValue | undefined): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const point = (index: number, value: number, from: number, to: number): PointView => ({ index, at: index, value, from, to, joined: index > 0 });

// Each bar starts where the one before ended, but totals start at zero.
function waterfall(series: Series): Derived {
  let level = 0;
  const points = (series.values?.values ?? []).map((given, index) => {
    const value = asNumber(given), total = series.subtotals?.includes(index), from = total ? 0 : level;
    level = total ? value : level + value;
    return point(index, value, from, level);
  });
  return { series, points };
}

// What a bar of a waterfall is, which decides its color: 0 up, 1 down, 2 a total.
export const stepOf = ({ values, subtotals }: Series, index: number): 0 | 1 | 2 => (subtotals?.includes(index) ? 2 : asNumber(values?.values[index]) < 0 ? 1 : 0);
export const STEPS = ['Increase', 'Decrease', 'Total'] as const;
export const STEP_COLORS = STEPS.length + 1; // as Office counts, which shows where they are shades of one

// The names of categories in order, with what belongs to each.
function grouped({ categories, values }: Series): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  let name = '';
  (values?.values ?? []).forEach((value, i) => {
    const given = categories?.values[i];
    if (given !== null && given !== undefined) name = String(given);
    if (typeof value !== 'number') return;
    const known = groups.get(name);
    if (known) known.push(value); else groups.set(name, [value]);
  });
  return groups;
}

const isSorted = (series: Series, chart: Chart): boolean => chart.series.some(({ owner, hidden }) => !hidden && owner !== undefined && chart.series[owner] === series);

const counted = (series: Series, names: readonly string[], values: readonly number[], format?: string): Derived => ({
  series: { ...series, categories: { values: names }, values: { values, ...(format !== undefined && { format }) } },
  points: values.map((value, i) => point(i, value, 0, value)),
});

// Counted in bins, or added up by category. Under a Pareto line the highest comes first.
function histogram(series: Series, chart: Chart): Derived {
  const format = series.values?.format;
  let bars: (readonly [name: string, value: number])[];
  if (series.aggregate) bars = [...grouped(series)].map(([name, values]) => [name, values.reduce((sum, value) => sum + value, 0)]);
  else {
    const bins = binsOf(numbersOf(series.values?.values), series.bins);
    bars = bins.map((bin, i) => [binName(bin, i, bins, series.bins ?? {}, (value) => numberText(value, 'General', {})), bin.count]);
  }
  if (isSorted(series, chart)) bars = bars.toSorted((a, b) => b[1] - a[1]);
  return counted(series, bars.map(([name]) => name), bars.map(([, value]) => value), series.aggregate ? format : undefined);
}

function paretoLine(series: Series, chart: Chart): Derived {
  const owner = series.owner === undefined ? undefined : chart.series[series.owner];
  if (!owner) return { series, points: [] };
  const { series: { categories }, points } = histogram(owner, chart), total = points.reduce((sum, { value }) => sum + value, 0) || 1;
  let sum = 0;
  return counted(series, (categories?.values ?? []).map(String), points.map(({ value }) => (sum += value) / total), '0%');
}

// Bars around the middle.
const funnel = (series: Series): Derived => ({ series, points: (series.values?.values ?? []).map((given, i) => point(i, asNumber(given), -asNumber(given) / 2, asNumber(given) / 2)) });

function boxWhisker(series: Series, chart: Chart): Derived {
  const names = categoryNames(chart, series.plot), groups = grouped(series);
  const boxes = names.map((name) => boxOf(groups.get(name) ?? [], series.quartiles));
  const points = boxes.flatMap((box, i) => (box ? [point(i, box.mean, Math.min(box.low, box.outliers[0] ?? box.low), Math.max(box.high, box.outliers.at(-1) ?? box.high))] : []));
  return { series: { ...series, categories: { values: names } }, points, boxes };
}

const categoryNames = ({ series }: Chart, plot: string): string[] => [...new Set(series.filter((one) => one.plot === plot).flatMap((one) => [...grouped(one).keys()]))];

const KINDS: Readonly<Partial<Record<PlotType, Kind>>> = {
  waterfall: { gapWidth: 0.5, derive: waterfall },
  histogram: { gapWidth: 0, derive: histogram },
  paretoLine: { gapWidth: 0, derive: paretoLine },
  boxWhisker: { gapWidth: 1, overlap: -12, derive: boxWhisker },
  funnel: { gapWidth: 0.06, derive: funnel },
};

const FREE: Axis = { id: ' free', type: 'value', hidden: true }; // for plots that show no values: an axis of their own

const sharesAxis = ({ displayUnits: _, ...axis }: Axis): Axis => ({ min: 0, max: 1, crossesAt: 'max', format: '0%', ...axis });

export function newerView(chart: Chart, plot: Plot, shown: readonly Shown[]): PlotView {
  const kind = KINDS[plot.type], own: SeriesView[] = [], named = shown[0]?.series.axes?.map((id) => chart.axes.find((axis) => axis.id === id)) ?? [];
  const category = named.find((axis) => axis?.type === 'category') ?? chart.axes.find(({ type }) => type === 'category');
  const values = chart.axes.filter(({ type }) => type === 'value'), given = named.find((axis) => axis?.type === 'value') ?? (plot.type === 'paretoLine' ? values[1] : undefined) ?? values[0];
  const derived = shown.map(({ series }) => (kind ? kind.derive(series, chart) : { series, points: [] }));
  const lying = plot.type === 'funnel', widest = rangeOf(derived.flatMap(({ points }) => points.map(({ to }) => Math.abs(to))))?.max ?? 0;
  const categoryAxis: Axis = { crossesAt: 'min', ...(category ?? { id: ' categories', type: 'category', hidden: true }), ...(lying && { reversed: true }) };
  const valueAxis: Axis = lying ? { ...FREE, min: -widest || -1, max: widest || 1 } : plot.type === 'paretoLine' && given ? sharesAxis(given) : given ?? FREE;
  const data: ChartData | undefined = derived.find(({ series }) => series.categories?.values.length)?.series.categories;
  const count = Math.max(0, ...derived.map(({ series, points }) => Math.max(series.categories?.values.length ?? 0, points.length)));
  const categories: Categories = { count, ...(data && { data }) };
  const { gapWidth = 1, overlap = 0 } = kind ?? {}, together = 1 + (Math.max(shown.length, 1) - 1) * (1 - overlap / 100); // the width of the bars, in bars
  const drawn: Plot = { ...plot, gapWidth: (categoryAxis.gapWidth ?? gapWidth) * together * 100, overlap, ...(lying && { horizontal: true }) };
  const whole: PlotView = { plot: drawn, categories, categoryAxis, valueAxis, series: own };
  shown.forEach(({ index }, i) => own.push({ ...derived[i]!, index, plot: whole }));
  return whole;
}
