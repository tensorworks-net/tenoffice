// What holds in every chart, and how to make it so again after several people changed one at once.
import type { Path } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import { createChart, seriesColor } from '../create.ts';
import type { Axis, Chart, LabelLook, Plot, PlotType, Series } from '../model.ts';
import { colorOf, recolored } from './colors.ts';
import { countOf } from '../filter.ts';
import { newIndices } from './context.ts';
import { canStand } from '../label-places.ts';
import { newId } from './kind.ts';

const AXES: Readonly<Partial<Record<PlotType, number>>> = { pie: 0, doughnut: 0, ofPie: 0, treemap: 0, sunburst: 0, map: 0, funnel: 0, waterfall: 0, histogram: 0, boxWhisker: 0, paretoLine: 0 };
const EXTRAS: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'line', 'area', 'scatter', 'bubble', 'stock']); // that may have trendlines and error bars

const isDone = ({ type, axes = [] }: Plot, all: readonly Axis[]): boolean => axes.length >= (AXES[type] ?? 2) && axes.every((id) => all.some((axis) => axis.id === id));
const misplaced = (look: LabelLook | undefined, plot: Plot): boolean => look?.position !== undefined && !canStand(plot, look.position);
const twice = (all: readonly (string | number)[]): number[] => all.flatMap((one, i) => (all.indexOf(one) < i ? [i] : []));

const isOrdered = (hidden: readonly number[], count: number): boolean => hidden.length < count && hidden.every((index, i) => index < count && (!i || index > hidden[i - 1]!));

export function* faultsOfChart(chart: Chart): Generator<string> {
  const { plots, series, axes, hiddenCategories } = chart;
  if (hiddenCategories && !isOrdered(hiddenCategories, countOf(chart))) yield 'hides categories that are not there, or all of them';
  if (!plots.length && series.length) yield 'has series but no plot';
  if (twice(plots.map(({ id }) => id)).length) yield 'has two plots of one id';
  if (twice(axes.map(({ id }) => id)).length) yield 'has two axes of one id';
  if (twice(series.map(({ index }) => index)).length) yield 'has two series of one index';
  for (const plot of plots) if (!isDone(plot, axes)) yield `has a plot of the type ${plot.type} without the axes it needs`;
  for (const { id, crosses } of axes) if (crosses !== undefined && !axes.some((axis) => axis.id === crosses)) yield `the axis ${id} crosses one that is not there`;
  for (const [i, { plot, owner, trendlines, errorBars, labels }] of series.entries()) {
    const own = plots.find(({ id }) => id === plot);
    if (owner !== undefined && (!series[owner] || owner === i)) yield `the series ${i} adds up one that is not there`;
    if (!own) { yield `the series ${i} is in no plot`; continue; }
    if ((trendlines || errorBars) && !EXTRAS.has(own.type)) yield `the series ${i} has trendlines or error bars, which the type ${own.type} cannot have`;
    if (misplaced(labels, own) || Object.values(labels?.points ?? {}).some((label) => misplaced(label, own))) yield `the series ${i} has labels where the type ${own.type} cannot have them`;
  }
}

export function repairChart(draft: Draft<unknown>, at: Path): void {
  const now = (): Chart => draft.get<Chart>(at)!;
  if (faultsOfChart(now()).next().done) return;
  const { hiddenCategories } = now();
  if (hiddenCategories && !isOrdered(hiddenCategories, countOf(now()))) {
    const hidden = [...new Set(hiddenCategories)].filter((index) => index < countOf(now())).sort((a, b) => a - b);
    draft.set([...at, 'hiddenCategories'], hidden.length && hidden.length < countOf(now()) ? hidden : undefined);
  }
  for (const key of ['plots', 'axes'] as const) for (const i of twice(now()[key].map(({ id }) => id)).reverse()) draft.remove([...at, key], i);
  if (!now().plots.length && now().series.length) draft.insert([...at, 'plots'], 0, [{ id: newId([]), type: 'bar', grouping: 'clustered' } satisfies Plot]);
  for (const [i, plot] of now().plots.entries()) if (!isDone(plot, now().axes)) giveAxes(draft, at, i);
  for (const [i, { id, crosses }] of now().axes.entries()) {
    if (crosses === undefined || now().axes.some((axis) => axis.id === crosses)) continue;
    const pair = now().plots.find(({ axes }) => axes?.includes(id))?.axes?.find((other) => other !== id);
    draft.set([...at, 'axes', i, 'crosses'], pair);
  }
  for (const i of now().series.flatMap(({ owner }, i) => (owner !== undefined && (!now().series[owner] || owner === i) ? [i] : [])).reverse()) draft.remove([...at, 'series'], i);
  for (const i of twice(now().series.map(({ index }) => index))) again(draft, [...at, 'series', i], now().series);
  for (const [i, series] of now().series.entries()) {
    const path = [...at, 'series', i], own = now().plots.find(({ id }) => id === series.plot) ?? now().plots[0]!;
    draft.set([...path, 'plot'], own.id);
    if (!EXTRAS.has(own.type)) draft.patch(path, { trendlines: undefined, errorBars: undefined });
    if (misplaced(series.labels, own)) draft.set([...path, 'labels', 'position'], undefined);
    for (const [point, label] of Object.entries(series.labels?.points ?? {})) if (misplaced(label, own)) draft.set([...path, 'labels', 'points', point, 'position'], undefined);
  }
}

// Two series added at once took the same number, and with it the same color.
function again(draft: Draft<unknown>, path: Path, all: readonly Series[]): void {
  const series = draft.get<Series>(path)!, [index = 0] = newIndices(all), color = colorOf(series), { fill, line, marker } = series;
  draft.set([...path, 'index'], index);
  if (!color || !equal(color, seriesColor(series.index))) return;
  for (const [key, look] of Object.entries(recolored({ fill, line, marker }, color, seriesColor(index)))) draft.turn([...path, key], look);
}

// The axes of the first plot that has some and is of the same sort, else new ones.
function giveAxes(draft: Draft<unknown>, at: Path, place: number): void {
  const { plots, axes } = draft.get<Chart>(at)!, { type, horizontal, threeD, grouping } = plots[place]!, isXY = type === 'scatter' || type === 'bubble', count = AXES[type] ?? 2;
  const like = plots.find((plot) => plot.axes && isDone(plot, axes) && plot.axes.length >= count && (plot.type === 'scatter' || plot.type === 'bubble') === isXY && !plot.horizontal === !horizontal);
  if (like) return draft.set([...at, 'plots', place, 'axes'], like.axes);
  const kind = isXY ? 'scatter' : type === 'funnel' ? 'funnel' : threeD && grouping === 'standard' ? 'column3DInDepth' : horizontal ? 'bar' : 'column';
  const made = createChart(kind, { series: [] }), ids = new Map<string, string>();
  for (const { id } of made.axes) ids.set(id, newId([...axes, ...[...ids.values()].map((one) => ({ id: one }))]));
  draft.insert([...at, 'axes'], axes.length, made.axes.map((axis) => ({ ...axis, id: ids.get(axis.id)!, ...(axis.crosses !== undefined && { crosses: ids.get(axis.crosses)! }) })));
  draft.set([...at, 'plots', place, 'axes'], made.plots[0]!.axes!.map((id) => ids.get(id)!));
}
