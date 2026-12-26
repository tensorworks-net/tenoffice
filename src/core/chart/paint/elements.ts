// What the parts of a chart are called, and which come first.
import { append } from '../../lists.ts';
import type { Item, Rect } from '../../paint/scene.ts';
import type { Chart, ExtendedPlotType, Plot, PlotType, Series } from '../model.ts';

// The kinds of Office 2016, which are written in a format of their own (cx:chartSpace).
const NEWER: ReadonlySet<PlotType> = new Set<PlotType>(['waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map'] satisfies ExtendedPlotType[]);
export const isNewer = ({ type }: Pick<Plot, 'type'>): boolean => NEWER.has(type);

// Of these, all but box plots show one series, and Office keeps the others hidden: it draws several over each other.
const SINGLE: ReadonlySet<PlotType> = new Set<PlotType>(['waterfall', 'treemap', 'sunburst', 'histogram', 'funnel', 'map']);
export const showsOne = ({ plots }: Pick<Chart, 'plots'>): boolean => plots.some(({ type }) => SINGLE.has(type));

// In which plots are drawn and listed in the legend: what covers most is behind.
export const PLOT_ORDER: Readonly<Partial<Record<PlotType, number>>> = { area: 0, surface: 0, bar: 1, histogram: 1, waterfall: 1, line: 2, stock: 2, paretoLine: 2, scatter: 3, bubble: 3 };
export const placeInOrder = (type: PlotType): number => PLOT_ORDER[type] ?? 1;

// What the things in a chart's scene were drawn for: the `source` of its items, which hit testing gives back.
export type ChartElement =
  | { readonly element: 'chart' | 'plotArea' | 'title' | 'legend' | 'dataTable' | 'floor' | 'sideWall' | 'backWall' }
  | { readonly element: 'legendEntry'; readonly entry: number }             // its place in the legend, as `Legend.entries` counts
  | { readonly element: 'axis' | 'axisTitle' | 'axisUnits' | 'majorGridlines' | 'minorGridlines'; readonly axis: string }
  | { readonly element: 'series'; readonly series: number; readonly point?: number } // the series' place in the chart
  | { readonly element: 'label'; readonly series: number; readonly point: number }
  | { readonly element: 'trendline' | 'trendlineLabel' | 'errorBars'; readonly series: number; readonly index: number }
  | { readonly element: 'dropLines' | 'highLowLines' | 'upBars' | 'downBars' | 'seriesLines'; readonly plot: string }
  | { readonly element: 'shape'; readonly shape: number };

export const elementOf = ({ source }: Item): ChartElement | undefined => (typeof source === 'object' && source !== null && 'element' in source ? source as ChartElement : undefined);

// The box of a title, whose place counts from there and not from what is seen of its letters.
const boxes = new WeakMap<Item, Rect>();
export const boxOf = (item: Item): Rect | undefined => boxes.get(item);
export function inBox(item: Item, box: Rect): Item {
  boxes.set(item, box);
  return item;
}

const ROUND: ReadonlySet<string> = new Set(['pie', 'doughnut', 'ofPie']), OWN_ENTRIES: ReadonlySet<string> = new Set(['surface', 'waterfall', 'treemap', 'sunburst', 'map', 'paretoLine']);

// Whether a series is drawn: a filter may hide it, or its cells are in hidden columns. Then Office writes where they are, but not what
// is in them, while the others have their values. The line of a Pareto chart goes with its bars.
export const isDrawn = ({ hidden, values, owner }: Series, { series, visibleOnly = true }: Pick<Chart, 'series' | 'visibleOnly'>): boolean =>
  !hidden && !(owner !== undefined && series[owner]?.hidden) && !(visibleOnly && values?.formula !== undefined && !values.values.length && series.some((other) => other.values?.values.length));

// What the legend lists, in the order in which its entries are counted: names that stay the same when things move.
export function entriesOf(chart: Chart): readonly string[] {
  const { plots, series } = chart;
  const entries: string[] = [], lines: string[] = [];
  for (const { id, type, varyColors } of plots.toSorted((a, b) => placeInOrder(a.type) - placeInOrder(b.type))) {
    const own = series.filter((one) => one.plot === id && isDrawn(one, chart));
    if (OWN_ENTRIES.has(type)) return [];
    if (varyColors && own[0] && (ROUND.has(type) || own.length === 1)) append(entries, Array.from({ length: Math.max(own[0].values?.values.length ?? 0, own[0].categories?.values.length ?? 0) }, (_, i) => `${id}:${i}`));
    else for (const { index, trendlines = [] } of own) { entries.push(`${index}`); append(lines, trendlines.map((_, i) => `${index}/${i}`)); }
  }
  return [...entries, ...lines];
}
