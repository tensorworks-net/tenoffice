// The series of a chart: which there are, in which order, and where their data comes from. These serve charts of cells,
// whose data are references, as well as charts with values of their own.
import type { Edit, Path } from '../../document/op.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import type { ChartSource, SourceSeries } from '../cells.ts';
import { seriesColor } from '../create.ts';
import type { Chart, Series } from '../model.ts';
import { showsOne } from '../paint/elements.ts';
import { colorOf, recolored } from './colors.ts';
import { entriesOf } from './elements.ts';
import { chosen, isFromCells, newIndices, onChart, orNothing, renumbered, touched, type Change, type ChartSelection } from './context.ts';

const LOOKS = ['fill', 'line', 'effects', 'marker', 'smooth', 'shape', 'invertIfNegative', 'invertedColor', 'explosion', 'bubble3D'] as const;
const NEWER = ['parentLabels', 'connectorLines', 'aggregate', 'bins', 'quartiles', 'meanLine', 'meanMarker', 'innerPoints', 'outliers', 'axes'] as const;

// What another series beside this one looks like: the same in its own color. Labels show the same things.
export function lookLike(series: Series, index: number): Partial<Series> {
  const look = Object.fromEntries([...LOOKS, ...NEWER].flatMap((key) => (series[key] === undefined ? [] : [[key, series[key]]]))) as Partial<Series>;
  const color = colorOf(series), { points: _, range: __, ...labels } = series.labels ?? {};
  return { ...(color ? recolored(look, color, seriesColor(index)) : look), ...(series.labels && { labels }) };
}

const isMain = ({ owner }: Series): boolean => owner === undefined; // not the line of a Pareto chart, which has no data

export function insertSeries(draft: Draft<unknown>, at: Path, position: number, sources: readonly SourceSeries[]): void {
  const { series, plots } = draft.get<Chart>(at)!, beside = series.slice(0, position).findLast(isMain) ?? series.find(isMain), plot = beside?.plot ?? plots[0]?.id;
  if (plot === undefined || !sources.length) return;
  const isBehind = showsOne({ plots }) && series.some((one) => isMain(one) && !one.hidden);
  const indices = newIndices(series, sources.length), made = sources.map(({ name, values, categories = beside?.categories, sizes }, i): Series => ({
    plot, index: indices[i]!, ...(name && { name }), ...(categories && { categories }), values, ...(sizes && { sizes }), ...(beside && lookLike(beside, indices[i]!)), ...((isBehind || (showsOne({ plots }) && i > 0)) && { hidden: true }),
  }));
  draft.insert([...at, 'series'], position, made);
  follow(draft, at, (index) => (index < position ? index : index + made.length));
}

// What names series by their place has to go along when they come, go and move.
function follow(draft: Draft<unknown>, at: Path, to: (index: number) => number | undefined): void {
  for (const [i, { owner }] of draft.get<Chart>(at)!.series.entries()) if (owner !== undefined) draft.set([...at, 'series', i, 'owner'], to(owner));
}

// The same for what the legend says of single entries. To be called after everything else, with the chart before.
export function followLegend(draft: Draft<unknown>, at: Path, before: Chart, renamed: (name: string) => string | undefined = (name) => name): void {
  const chart = draft.get<Chart>(at)!, old = entriesOf(before);
  if (!chart.legend?.entries) return;
  const now = new Map(entriesOf(chart).map((name, i) => [name, i]));
  draft.set([...at, 'legend', 'entries'], renumbered(chart.legend.entries, (entry) => (old.length ? now.get(renamed(old[entry] ?? '') ?? '') : entry)));
}

export function addSeries(document: unknown, selection: ChartSelection, source: SourceSeries, position?: number): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const { series } = chart, all = series.filter(isMain).length, place = Math.max(0, Math.min(position ?? all, series.length));
    insertSeries(draft, at, place, [source]);
    if (!draft.ops.length) return undefined;
    followLegend(draft, at, chart);
    touched(draft, at);
    return { element: 'series', series: place };
  });
}

export function dropSeries(draft: Draft<unknown>, at: Path, gone: ReadonlySet<number>): void {
  const { series } = draft.get<Chart>(at)!, all = new Set([...gone, ...series.flatMap(({ owner }, i) => (owner !== undefined && gone.has(owner) ? [i] : []))]);
  // The workbook beside the chart is told what to clear.
  const { workbook } = draft.get<Chart>(at)!, cells = workbook ? [...gone].flatMap((index) => [series[index]?.values?.formula, series[index]?.sizes?.formula].filter((formula) => formula)) : [];
  if (cells.length) draft.set([...at, 'workbook', 'dropped'], [...(workbook!.dropped ?? []), ...cells]);
  for (const index of [...series.keys()].reverse()) if (all.has(index)) draft.remove([...at, 'series'], index);
  const left = [...series.keys()].filter((index) => !all.has(index)), now = new Map(left.map((old, i) => [old, i]));
  follow(draft, at, (index) => now.get(index));
  tidy(draft, at);
  const rest = draft.get<Chart>(at)!, next = rest.series.findIndex(isMain);
  if (showsOne(rest) && next >= 0 && rest.series.every((one) => !isMain(one) || one.hidden) && series.some((one) => isMain(one) && !one.hidden)) draft.set([...at, 'series', next, 'hidden'], undefined);
}

// Plots that have no series any more go, but for one, and then axes that no plot stands on.
export function tidy(draft: Draft<unknown>, at: Path): void {
  const { series, plots } = draft.get<Chart>(at)!, used = new Set(series.map(({ plot }) => plot));
  const kept = plots.some(({ id }) => used.has(id)) ? used : new Set([plots[0]?.id]);
  for (const [i, { id }] of [...plots.entries()].reverse()) if (!kept.has(id)) draft.remove([...at, 'plots'], i);
  const now = draft.get<Chart>(at)!, axes = new Set([...now.plots, ...now.series].flatMap((one) => one.axes ?? []));
  if (now.plots.length < plots.length) for (const [i, { id }] of [...now.axes.entries()].reverse()) if (!axes.has(id)) draft.remove([...at, 'axes'], i);
}

// Without `which`, the selected one.
export function removeSeries(document: unknown, selection: ChartSelection, which: readonly number[] | undefined = selection.element ? undefined : []): Edit<ChartSelection> {
  const { ops } = onChart(document, selection, (draft, at, chart) => {
    const gone = new Set((which ?? chosen(chart, selection.element)).filter((index) => chart.series[index]));
    if (!gone.size) return;
    dropSeries(draft, at, gone);
    followLegend(draft, at, chart);
    touched(draft, at);
  });
  return ops.length ? { ops, selection: { path: selection.path } } : { ops, selection };
}

// Before the one that is at `to` now.
export function moveSeries(document: unknown, selection: ChartSelection, from: number, count: number, to: number): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const all = chart.series.filter(isMain).length, many = Math.min(count, all - from), before = Math.max(0, Math.min(to, all)), place = before > from ? before - many : before;
    if (from < 0 || many <= 0 || (before >= from && before <= from + many)) return undefined;
    draft.move([...at, 'series'], from, many, place);
    follow(draft, at, (index) => { const other = index < from ? index : index - many; return index >= from && index < from + many ? index - from + place : other < place ? other : other + many; });
    followLegend(draft, at, chart);
    touched(draft, at);
    return { element: 'series', series: place };
  });
}

// Name, values, categories (or x) and sizes of one series.
export const setSeriesData = (document: unknown, selection: ChartSelection, series: number, change: Change<SourceSeries>): Edit<ChartSelection> =>
  onChart(document, selection, (draft, at, chart) => {
    if (!chart.series[series]) return;
    draft.patch([...at, 'series', series], inPlace(draft, at, series, change));
    if (draft.ops.length) touched(draft, at);
  });

// Other data for all of the chart, as from another range of cells, or the same with rows for columns: series keep their
// looks by their place, new ones look like the last.
export const setSource = (document: unknown, selection: ChartSelection, source: ChartSource): Edit<ChartSelection> =>
  onChart(document, selection, (draft, at, chart) => {
    fill(draft, at, source);
    if (chart.hiddenCategories) draft.set([...at, 'hiddenCategories'], undefined); // these were others
    followLegend(draft, at, chart);
    if (draft.ops.length) touched(draft, at);
  });

// In a chart with values of its own, others go into the same cells of its workbook.
function inPlace(draft: Draft<unknown>, at: Path, series: number, change: Change<SourceSeries>): object {
  const chart = draft.get<Chart>(at)!, old = chart.series[series];
  if (isFromCells(chart)) return orNothing(change);
  return Object.fromEntries(Object.entries(change).map(([key, data]) => { const formula = old?.[key as 'values']?.formula; return [key, data && data.formula === undefined && formula !== undefined ? { ...data, formula } : data ?? undefined]; }));
}

export function fill(draft: Draft<unknown>, at: Path, { categories, series: sources }: ChartSource): void {
  const { series } = draft.get<Chart>(at)!, places = [...series.entries()].filter(([, one]) => isMain(one)).map(([i]) => i);
  if (!sources.length) return;
  for (const [i, place] of places.slice(0, sources.length).entries()) {
    const { name, values, sizes, categories: own = categories } = sources[i]!;
    draft.patch([...at, 'series', place], inPlace(draft, at, place, { name, categories: own, values, sizes }));
  }
  if (places.length > sources.length) dropSeries(draft, at, new Set(places.slice(sources.length)));
  else insertSeries(draft, at, places.length, sources.slice(places.length).map((one) => ({ ...one, ...(categories && !one.categories && { categories }) })));
}

// Hidden ones stay in the chart's data, and are not drawn. Where one is shown at a time, it takes the place of the other.
export const hideSeries = (document: unknown, selection: ChartSelection, hidden: boolean): Edit<ChartSelection> =>
  onChart(document, selection, (draft, at, chart) => {
    const which = chosen(chart, selection.element);
    for (const index of which) draft.set([...at, 'series', index, 'hidden'], hidden || undefined);
    if (!hidden && which.length === 1 && showsOne(chart)) for (const [index, one] of chart.series.entries()) if (isMain(one) && index !== which[0]) draft.set([...at, 'series', index, 'hidden'], true);
    followLegend(draft, at, chart);
  });
