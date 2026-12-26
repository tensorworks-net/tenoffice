// The filter of a chart, which hides categories. They stay in its data; what is drawn is the chart without them, and so is
// what a file has for programs that know nothing of filters.
import type { Chart, ChartData, Series } from './model.ts';
import { entriesOf, isNewer } from './paint/elements.ts';
import { largest } from './scale.ts';

export const countOf = ({ series }: Pick<Chart, 'series'>): number =>
  largest(series.flatMap(({ values, sizes, categories }) => [values, sizes, categories].map((data) => data?.values.length ?? 0)));

// Properties by number (of points, of the entries in a legend) after some have come, gone or moved.
export function renumbered<T>(numbered: Readonly<Record<number, T>> | undefined, to: (index: number) => number | undefined): Readonly<Record<number, T>> | undefined {
  const next = Object.entries(numbered ?? {}).flatMap(([index, value]) => { const now = to(Number(index)); return now === undefined ? [] : [[now, value] as const]; });
  return next.length ? Object.fromEntries(next) : undefined;
}

// The chart with other categories: `data` makes the lists of values and names anew, `to` says where one goes that was there.
export function withCategories(chart: Chart, data: (own: ChartData) => ChartData, to: (index: number) => number | undefined): Chart {
  const listed = (own: ChartData): ChartData => (own.values.length > 1 ? data(own) : own); // one amount is for all
  const series = chart.series.map((one): Series => {
    const { points: _, labels, categories, values, sizes, errorBars, ...rest } = one, { points: __, range, ...look } = labels ?? {};
    const points = renumbered(one.points, to), own = renumbered(labels?.points, to);
    return {
      ...rest, ...(points && { points }), ...(categories && { categories: data(categories) }), ...(values && { values: data(values) }), ...(sizes && { sizes: data(sizes) }),
      ...(labels && { labels: { ...look, ...(own && { points: own }), ...(range && { range: data(range) }) } }),
      ...(errorBars && { errorBars: errorBars.map((bars) => ({ ...bars, ...(bars.plus && { plus: listed(bars.plus) }), ...(bars.minus && { minus: listed(bars.minus) }) })) }),
    };
  });
  const plots = chart.plots.map((plot) => (plot.splitPoints ? { ...plot, splitPoints: plot.splitPoints.flatMap((index) => to(index) ?? []) } : plot));
  const next: Chart = { ...chart, plots, series }, { legend } = chart;
  if (!legend?.entries) return next;
  const { entries: _, ...rest } = legend, entries = renumbered(legend.entries, entriesInto(next, chart, to));
  return { ...next, legend: { ...rest, ...(entries && { entries }) } };
}

// Where the entries of a chart's legend are in that of the same chart with other categories.
export function entriesInto(next: Chart, chart: Chart, to: (index: number) => number | undefined): (entry: number) => number | undefined {
  const names = entriesOf(chart), now = new Map(entriesOf(next).map((name, i) => [name, i]));
  return (entry) => {
    const [plot, point] = names[entry]?.split(':') ?? [];
    return now.get(point === undefined ? plot ?? '' : `${plot}:${to(Number(point))}`);
  };
}

// The places of the categories that are left, if some are hidden.
export function shownCategories(chart: Chart): readonly number[] | undefined {
  const hidden = new Set(chart.hiddenCategories), count = hidden.size && !chart.plots.some(isNewer) ? countOf(chart) : 0;
  const shown = Array.from({ length: count }, (_, i) => i).filter((index) => !hidden.has(index));
  return shown.length < count ? shown : undefined;
}

export function withoutHidden(chart: Chart, shown = shownCategories(chart)): Chart {
  if (!shown) return chart;
  const { hiddenCategories: _, ...rest } = chart, places = new Map(shown.map((index, i) => [index, i]));
  return withCategories(rest, (data) => only(data, shown), (index) => places.get(index));
}

// The formula stays that of all. A group is named at the first of its members that is left.
export function only({ values, levels, formats, ...rest }: ChartData, shown: readonly number[]): ChartData {
  const places = new Map(shown.map((index, i) => [index, i])), own = renumbered(formats, (index) => places.get(index));
  const pick = <T>(list: readonly T[]): T[] => shown.filter((index) => index < list.length).map((index) => list[index]!);
  return {
    ...rest, values: pick(values), ...(own && { formats: own }),
    ...(levels && { levels: levels.map((names) => {
      let first = 0;
      const groups = names.map((name, index) => (name === null ? first : first = index));
      return pick(groups).map((group, i, all) => (i && all[i - 1] === group ? null : names[group]!));
    }) }),
  };
}
