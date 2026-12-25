// What kind of chart it is: for all of it, or for some series, which makes a combination. The data stay, and with them all
// that has a meaning in the new kind too: titles, the scale of the axes, colors, labels, trendlines.
import type { Edit, Path } from '../../document/op.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import { CHART_KINDS, createChart, seriesColor, type ChartKind } from '../create.ts';
import type { Axis, Chart, DataLabels, LabelPosition, Plot, PlotType, Series } from '../model.ts';
import { placeInOrder } from '../paint/elements.ts';
import { isNewer } from '../paint/newer.ts';
import { colorOf, recolored } from './colors.ts';
import { chosen, onChart, type ChartSelection } from './context.ts';
import { sourceOf } from '../table.ts';
import { isVaried } from './points.ts';
import { followLegend, tidy } from './series.ts';

export const newId = (taken: readonly { readonly id: string }[]): string => {
  for (;;) {
    const id = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000_000));
    if (!taken.some((one) => one.id === id)) return id;
  }
};

// ---- which it is ----

const TELLING = ['type', 'threeD', 'horizontal', 'second', 'radarStyle', 'wireframe'] as const;
const groupingOf = ({ type, grouping, threeD }: Partial<Plot>): string => (type === 'bar' ? grouping ?? 'clustered' : type === 'line' || type === 'area' ? (grouping === 'clustered' ? 'standard' : grouping ?? 'standard') : threeD ? '3' : '');
const isAlike = (a: Partial<Plot>, b: Partial<Plot>): boolean => TELLING.every((key) => (a[key] || undefined) === (b[key] || undefined) || (key === 'radarStyle' && a[key] !== 'filled' && b[key] !== 'filled')) && groupingOf(a) === groupingOf(b);

const hasLine = ({ line }: Series, automatic: boolean): boolean => (line?.fill ? line.fill.type !== 'none' : automatic);
const hasMarkers = ({ marker }: Series, automatic: boolean): boolean => (marker?.symbol ? marker.symbol !== 'none' : automatic);
const LINES: Readonly<Record<string, readonly [ChartKind, ChartKind]>> = { standard: ['line', 'lineMarkers'], stacked: ['lineStacked', 'lineMarkersStacked'], percentStacked: ['linePercent', 'lineMarkersPercent'] };

// The kind in the gallery that a chart or some of its series are of, if they are of one.
export function kindOf(chart: Chart, series: readonly number[] = [...chart.series.keys()]): ChartKind | undefined {
  const own = series.flatMap((i) => chart.series[i] ?? []).filter(({ owner }) => owner === undefined), used = new Set(own.map(({ plot }) => plot)), plots = chart.plots.filter(({ id }) => used.has(id)), [plot] = plots, first = own[0];
  if (!plot || !first) return undefined;
  if (chart.series.some(({ owner }) => owner !== undefined)) return 'pareto';
  if (plots.length > 1) return combinationOf(plots);
  if (plot.type === 'line' && !plot.threeD) return entryOf(LINES, groupingOf(plot))?.[Number(own.some((one) => hasMarkers(one, plot.markers === true)))];
  if (plot.type === 'radar' && plot.radarStyle !== 'filled') return own.some((one) => hasMarkers(one, plot.radarStyle === 'marker')) ? 'radarMarkers' : 'radar';
  if (plot.type === 'bubble') return first.bubble3D ?? plot.bubble3D ? 'bubble3D' : 'bubble';
  if (plot.type === 'stock') return plot.upDownBars ? 'stockOpenHighLowClose' : 'stockHighLowClose';
  if (plot.type === 'scatter') {
    const style = plot.scatterStyle ?? 'marker', drawn = own.some((one) => hasLine(one, style !== 'marker' && style !== 'none')), dots = own.some((one) => hasMarkers(one, style !== 'line' && style !== 'smooth' && style !== 'none'));
    return !drawn ? 'scatter' : own.some(({ smooth }) => smooth ?? style.startsWith('smooth')) ? (dots ? 'scatterSmoothMarkers' : 'scatterSmooth') : dots ? 'scatterLinesMarkers' : 'scatterLines';
  }
  const isInDepth = plot.type === 'bar' && plot.threeD && plot.grouping === 'standard';
  return isInDepth && !plot.horizontal ? 'column3DInDepth' : (Object.keys(CHART_KINDS) as ChartKind[]).find((name) => isAlike(CHART_KINDS[name].plot, plot) && !('before' in CHART_KINDS[name]));
}

function combinationOf([back, front, more]: readonly Plot[]): ChartKind | undefined {
  if (more || !back || !front) return undefined;
  const isSecond = back.axes?.[1] !== front.axes?.[1];
  if (front.type === 'stock') return front.upDownBars ? 'stockVolumeOpenHighLowClose' : 'stockVolumeHighLowClose';
  if (back.type === 'bar' && front.type === 'line') return isSecond ? 'columnLineSecondary' : 'columnLine';
  return back.type === 'area' && front.type === 'bar' ? 'areaColumn' : undefined;
}

// ---- looks ----

// What a series looks like in the new kind, in the color it had. One that left its looks to the chart still does, but
// for what makes the kind: that there are no markers, or no lines.
export function lookIn(kind: ChartKind, series: Series, made: Series, isNew = false): Partial<Series> {
  const { plot: _, index, name: __, categories: ___, values: ____, sizes: _____, points: ______, labels: _______, ...look } = made;
  // Slices that have colors say that this chart writes them out, and the newer kinds never say them.
  const own = colorOf(series) ?? (isNew || Object.values(series.points ?? {}).some(colorOf) ? seriesColor(series.index) : undefined);
  if (own) return recolored(look, seriesColor(index), own);
  if (!('look' in CHART_KINDS[kind])) return look;
  const { marker, line, smooth, bubble3D } = look;
  return { ...(marker?.symbol === 'none' && { marker: { symbol: 'none' } }), ...(line?.fill?.type === 'none' && made.marker && { line }), ...(smooth && { smooth }), ...(bubble3D && { bubble3D }) };
}

const LOOKS = ['fill', 'line', 'marker', 'smooth', 'shape', 'explosion', 'bubble3D', 'invertIfNegative', 'invertedColor', 'picture', 'parentLabels', 'connectorLines', 'subtotals', 'aggregate', 'bins', 'quartiles', 'meanLine', 'meanMarker', 'innerPoints', 'outliers', 'regions', 'axes', 'owner'] as const;

const POSITIONS: Readonly<Partial<Record<PlotType, readonly LabelPosition[]>>> = {
  bar: ['center', 'insideBase', 'insideEnd', 'outsideEnd'], line: ['bottom', 'center', 'left', 'right', 'top'], scatter: ['bottom', 'center', 'left', 'right', 'top'], bubble: ['bottom', 'center', 'left', 'right', 'top'],
  pie: ['bestFit', 'center', 'insideEnd', 'outsideEnd'], ofPie: ['bestFit', 'center', 'insideEnd', 'outsideEnd'], waterfall: ['center', 'insideBase', 'insideEnd', 'outsideEnd'], funnel: ['center', 'insideBase', 'insideEnd', 'outsideEnd'],
  stock: ['bottom', 'center', 'left', 'right', 'top'], radar: ['outsideEnd'], histogram: ['center', 'insideBase', 'insideEnd', 'outsideEnd'], boxWhisker: ['bottom', 'center', 'left', 'right', 'top'],
};
// Office takes a file for damaged that says of a label that it is where labels of this kind cannot be.
export const canStand = ({ type, grouping, threeD }: Partial<Plot>, position: LabelPosition): boolean => !threeD && (POSITIONS[type!] ?? []).includes(position) && !(position === 'outsideEnd' && type === 'bar' && grouping !== undefined && grouping !== 'clustered');

function fitting(labels: DataLabels | undefined, plot: Plot): DataLabels | undefined {
  if (!labels) return undefined;
  const right = <T extends { readonly position?: LabelPosition }>({ position, ...rest }: T): Omit<T, 'position'> => (position && canStand(plot, position) ? { position, ...rest } : rest);
  const { points, ...all } = right(labels), isPie = plot.type === 'pie' || plot.type === 'ofPie' || plot.type === 'doughnut', { showPercent, ...others } = all;
  return { ...(isPie ? all : { ...others, ...(showPercent && !others.showValue && { showValue: true }) }), ...(points && { points: Object.fromEntries(Object.entries(points).map(([i, one]) => [i, right(one)])) }) };
}

const TRENDS: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'line', 'area', 'scatter', 'bubble', 'stock']);
export const canTrend = ({ type, threeD, grouping }: Plot): boolean => TRENDS.has(type) && !threeD && grouping !== 'stacked' && grouping !== 'percentStacked';
export const canErr = ({ type, threeD }: Plot): boolean => TRENDS.has(type) && !threeD;

// ---- axes ----

const OF_ALL = ['hidden', 'title', 'font', 'paragraph', 'body', 'fill', 'line', 'effects', 'majorTicks', 'minorTicks', 'labels', 'majorGridlines', 'minorGridlines', 'reversed'] as const;
const OF_VALUES = ['min', 'max', 'logBase', 'majorUnit', 'minorUnit', 'displayUnits', 'crossesAt', 'format', 'formatLinked'] as const;
const OF_CATEGORIES = ['labelAlign', 'labelOffset', 'labelEvery', 'tickEvery', 'singleLevel', 'baseTimeUnit', 'majorTimeUnit', 'minorTimeUnit', 'auto', 'format', 'formatLinked', 'crossesAt'] as const;

// The new axis with what the old one in its role had. A scale is only taken over by an axis of the same sort, and not
// between shares and values.
function axisLike(made: Axis, old: Axis, isSameScale: boolean): Axis {
  const isValue = made.type === 'value', alike = isValue === (old.type === 'value');
  const keys: readonly (keyof Axis)[] = [...OF_ALL, ...(!alike ? [] : isValue ? (isSameScale ? OF_VALUES : []) : OF_CATEGORIES)];
  const { majorGridlines: _, minorGridlines: __, ...rest } = made;
  return { ...rest, ...(alike && !isValue && old.type === 'date' && { type: 'date' }), ...Object.fromEntries(keys.flatMap((key) => (old[key] === undefined ? [] : [[key, old[key]]]))) } as Axis;
}

const isPercent = (plot: Plot | undefined): boolean => plot?.grouping === 'percentStacked';

// Axes in their roles, those of the first plot first.
const roles = ({ plots: [first, ...others], axes }: Pick<Chart, 'plots' | 'axes'>): (Axis | undefined)[] =>
  [first, others.find((plot) => plot.axes?.[1] !== first?.axes?.[1])].flatMap((plot) => [0, 1].map((i) => axes.find(({ id }) => plot && id === plot.axes?.[i])));

// Plots and axes keep their ids, so that they are still the same to whoever changes them at the same time.
function withIds(made: Chart, old: Chart): Chart {
  const plots = new Map<string, string>(), axes = new Map<string, string>(), before = roles(old);
  const fresh = (taken: Map<string, string>, all: readonly { readonly id: string }[]): string => newId([...all, ...[...taken.values()].map((id) => ({ id }))]);
  for (const [i, { id }] of made.plots.entries()) plots.set(id, old.plots[i]?.id ?? fresh(plots, old.plots));
  for (const [i, axis] of roles(made).entries()) if (axis && before[i] && !axes.has(axis.id) && ![...axes.values()].includes(before[i].id)) axes.set(axis.id, before[i].id);
  for (const { id } of made.axes) if (!axes.has(id)) axes.set(id, fresh(axes, old.axes));
  const named = (ids: readonly string[]): string[] => ids.map((id) => axes.get(id)!);
  return {
    ...made, plots: made.plots.map((plot) => ({ ...plot, id: plots.get(plot.id)!, ...(plot.axes && { axes: named(plot.axes) }) })),
    axes: made.axes.map((axis) => ({ ...axis, id: axes.get(axis.id)!, ...(axis.crosses !== undefined && { crosses: axes.get(axis.crosses)! }) })),
    series: made.series.map((series) => ({ ...series, plot: plots.get(series.plot)!, ...(series.axes && { axes: named(series.axes) }) })),
  };
}

// ---- all of the chart ----

export function setKind(document: unknown, selection: ChartSelection, kind: ChartKind): Edit<ChartSelection> {
  const edit = onChart(document, selection, (draft, at, chart) => {
    const main = chart.series.filter(({ owner }) => owner === undefined);
    if (!main.length) return;
    const made = withIds(createChart(kind, sourceOf(chart), { title: '' }), chart), wasVaried = chart.plots[0]?.varyColors === true, isVaried = made.plots.at(-1)!.varyColors === true;
    const plots = made.plots, plotOf = (series: Series): Plot => plots.find(({ id }) => id === series.plot)!;
    const isModern = chart.plots.some(isNewer), before = roles(chart), now = roles(made), isSameScale = isPercent(chart.plots[0]) === isPercent(plots[0]);
    const axes = made.axes.map((axis) => { const role = now.indexOf(axis), old = role < 0 ? chart.axes.find(({ type }) => type === axis.type && type === 'series') : before[role]; return old ? axisLike(axis, old, isSameScale) : axis; });

    draft.turn([...at, 'plots'], plots.map((plot, i) => ({ ...plot, ...(chart.plots[i]?.labels && { labels: fitting(chart.plots[i]!.labels, plot) }) })));
    draft.turn([...at, 'axes'], axes);
    let place = 0;
    const next = made.series.map((one): Series => {
      if (one.owner !== undefined) return one;
      const old = main[place++]!, plot = plotOf(one), keepsPoints = wasVaried === isVaried && !['treemap', 'sunburst'].includes(plot.type);
      const { labels, trendlines, errorBars, points, sizes, ...rest } = Object.fromEntries(Object.entries(old).filter(([key]) => !(LOOKS as readonly string[]).includes(key))) as unknown as Series;
      const wanted = labels ? fitting(labels, plot) : one.labels;
      return {
        ...rest, ...(sizes && plot.type === 'bubble' && { sizes }), ...lookIn(kind, old, one, isModern), plot: one.plot, ...(wanted && { labels: wanted }), ...(trendlines && canTrend(plot) && { trendlines }), ...(errorBars && canErr(plot) && { errorBars }),
        ...(keepsPoints ? points && { points } : isVaried && (isModern || colorOf(old)) && one.points && { points: one.points }),
      };
    });
    // Their colors are counted on from the others'.
    const last = next.reduce((most, { index, owner }) => (owner === undefined ? Math.max(most, index) : most), 0);
    draft.turn([...at, 'series'], next.map((one, i) => (one.owner === undefined ? one : { ...one, index: last + 1 + i - main.length })));

    const becomesNewer = 'newer' in CHART_KINDS[kind], first = plots.at(-1)!, isRound = !first.axes;
    draft.set([...at, 'view'], first.threeD || first.type === 'surface' ? (chart.view && chart.plots.some(({ threeD }) => threeD) === Boolean(first.threeD) ? chart.view : made.view) : undefined);
    if (!first.threeD) draft.patch(at, { floor: undefined, sideWall: undefined, backWall: undefined });
    if (isRound || first.type === 'scatter' || first.type === 'bubble' || becomesNewer) draft.set([...at, 'dataTable'], undefined);
    if (becomesNewer !== isModern) draft.patch(at, { styleSheet: undefined, parts: undefined });
    if (becomesNewer && chart.hiddenCategories) draft.set([...at, 'hiddenCategories'], undefined);
    if (chart.plotArea?.layout) draft.set([...at, 'plotArea', 'layout'], undefined); // it was made for the other kind
    if (isRound && !chart.legend && made.legend && chart.series.length === 1) draft.set([...at, 'legend'], made.legend);
    followLegend(draft, at, chart);
  });
  return edit.ops.length ? { ops: edit.ops, selection: { path: selection.path } } : edit;
}

// ---- some series ----

const COMBINED: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'line', 'area', 'scatter', 'pie', 'doughnut', 'ofPie', 'radar']);
export const canCombine = (kind: ChartKind): boolean => { const { plot } = CHART_KINDS[kind]; return COMBINED.has(plot.type) && !('threeD' in plot) && !('before' in CHART_KINDS[kind]); };

const SECOND = { left: 'right', right: 'left', bottom: 'top', top: 'bottom' } as const, TURNED = { left: 'bottom', bottom: 'left', right: 'top', top: 'right' } as const;

// A second pair of axes like the first: the values at the other side, the categories unseen. Turned, for bars that lie
// among columns that stand, or the other way round.
function secondAxes(draft: Draft<unknown>, at: Path, [x, y]: readonly Axis[], isTurned = false): readonly string[] {
  const { axes } = draft.get<Chart>(at)!, first = newId(axes), second = newId([...axes, { id: first }]), { title: _, majorGridlines: __, minorGridlines: ___, min: ____, max: _____, majorUnit: ______, minorUnit: _______, ...values } = y!;
  const { title: a, majorGridlines: b, minorGridlines: c, ...names } = x!;
  const sideOf = (axis: Axis, usual: 'left' | 'bottom'): Axis['position'] & string => (isTurned ? TURNED[axis.position ?? usual] : axis.position ?? usual);
  draft.insert([...at, 'axes'], axes.length, [
    { ...names, id: first, crosses: second, position: sideOf(x!, 'bottom'), hidden: true }, { ...values, id: second, crosses: first, crossesAt: 'max', position: SECOND[sideOf(y!, 'left')], hidden: false },
  ] satisfies Axis[]);
  return [first, second];
}

// The plot that series of this shape go to on these axes, a new one if there is none.
function plotFor(draft: Draft<unknown>, at: Path, shape: Partial<Plot> & Pick<Plot, 'type'>, axes: readonly string[] | undefined, isFree: (plot: Plot) => boolean): string {
  const { plots } = draft.get<Chart>(at)!, known = plots.find((plot) => equal(plot.axes, axes) && isAlike(plot, shape)) ?? plots.find((plot) => equal(plot.axes, axes) && plot.type === shape.type && plot.horizontal === shape.horizontal && isFree(plot));
  if (known) {
    if (!isAlike(known, shape)) draft.turn([...at, 'plots', plots.indexOf(known)], { ...shape, id: known.id, ...(axes && { axes }), ...(known.labels && { labels: known.labels }) });
    return known.id;
  }
  const id = newId(plots), place = plots.findLastIndex(({ type }) => placeInOrder(type) <= placeInOrder(shape.type)) + 1;
  draft.insert([...at, 'plots'], place, [{ ...shape, id, ...(axes && { axes }) }]);
  return id;
}

// What stands on a pair of axes together: points by two numbers, bars that lie, and everything else.
const standing = ({ type, horizontal }: Partial<Plot>): string => (type === 'scatter' ? 'pairs' : type === 'bar' && horizontal ? 'lying' : 'standing');

// The axes for series of this shape: those they are on if these suit them, or others that do, or new ones at the other sides.
// A chart has no more than two pairs, so there may be none for them.
function axesFor(draft: Draft<unknown>, at: Path, shape: Partial<Plot>, made: Chart, old: Plot, isLeaving: (series: number) => boolean): readonly string[] | undefined {
  const { plots, series, axes } = draft.get<Chart>(at)!, staying = plots.filter(({ id }) => series.some(({ plot, owner }, i) => plot === id && owner === undefined && !isLeaving(i)));
  const wanted = standing(shape), suits = (plot: Plot): boolean => plot.axes !== undefined && standing(plot) === wanted, known = [old, ...staying].find(suits)?.axes;
  if (known) return known;
  const taken = staying.filter((plot, i) => plot.axes && staying.findIndex((other) => equal(other.axes, plot.axes)) === i), first = taken[0];
  if (taken.length > 1) return undefined;
  const pair = (first?.axes ?? []).flatMap((id) => axes.find((axis) => axis.id === id) ?? []);
  if (first && pair.length === 2 && wanted !== 'pairs' && standing(first) !== 'pairs') return secondAxes(draft, at, pair, true);
  const a = newId(axes), b = newId([...axes, { id: a }]), [x, y] = made.axes as readonly [Axis, Axis];
  draft.insert([...at, 'axes'], axes.length, (first
    ? [{ ...x, id: a, crosses: b, position: SECOND[x.position ?? 'bottom'], majorGridlines: undefined, hidden: true }, { ...y, id: b, crosses: a, crossesAt: 'max' as const, position: SECOND[y.position ?? 'left'], majorGridlines: undefined }]
    : [{ ...x, id: a, crosses: b }, { ...y, id: b, crosses: a }]).map(clean));
  return [a, b];
}

// The selected series as another kind, the others as they are: a combination. All of them if no other kind stands beside this one.
export function setSeriesKind(document: unknown, selection: ChartSelection, kind: ChartKind, which?: readonly number[]): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const wanted = (which ?? chosen(chart, selection.element)).filter((i) => chart.series[i] && chart.series[i].owner === undefined), rest = chart.series.filter((_, i) => !wanted.includes(i));
    const used = chart.plots.filter(({ id }) => rest.some(({ plot }) => plot === id));
    if (!wanted.length) return;
    if (!used.length || !canCombine(kind) || used.some(({ type, threeD }) => !COMBINED.has(type) || threeD)) return draft.add(...setKind(document, { path: selection.path }, kind).ops);
    const made = createChart(kind, sourceOf({ series: wanted.map((i) => chart.series[i]!) }), { title: '' }), { id: _, axes, ...shape } = made.plots[0]!, waiting = new Set(wanted);
    for (const [i, index] of wanted.entries()) {
      const series = chart.series[index]!, old = draft.get<Chart>(at)!.plots.find(({ id }) => id === series.plot)!, on = axes && axesFor(draft, at, shape, made, old, (one) => waiting.has(one));
      if (axes && !on) continue;
      const plot = plotFor(draft, at, shape, on, ({ id }) => draft.get<Chart>(at)!.series.every((one, j) => one.plot !== id || wanted.includes(j)));
      const { labels } = series, target = draft.get<Chart>(at)!.plots.find(({ id }) => id === plot)!, wasVaried = isVaried(chart, old), look = lookIn(kind, series, made.series[i]!);
      draft.patch([...at, 'series', index], {
        ...Object.fromEntries(LOOKS.map((key) => [key, undefined])), ...look, plot, labels: fitting(labels, target), ...(!canTrend(target) && { trendlines: undefined }), ...(!canErr(target) && { errorBars: undefined }),
        ...(wasVaried !== (shape.varyColors === true) && { points: made.series[i]!.points }),
      });
      waiting.delete(index);
    }
    tidy(draft, at);
    followLegend(draft, at, chart);
  });
}
const clean = <T extends object>(values: T): T => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

// The selected series on axes of their own, at the other side; or back on the first ones.
export function setSecondary(document: unknown, selection: ChartSelection, secondary: boolean, which?: readonly number[]): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const main = chart.plots.find(({ axes, threeD, type }) => axes && !threeD && COMBINED.has(type)), pair = (axes: readonly string[] | undefined): Axis[] => (axes ?? []).flatMap((id) => draft.get<Chart>(at)!.axes.find((axis) => axis.id === id) ?? []);
    if (!main) return;
    for (const index of which ?? chosen(chart, selection.element)) {
      const { plots, series } = draft.get<Chart>(at)!, own = series[index], plot = plots.find(({ id }) => id === own?.plot), base = plots.find(({ axes }) => equal(axes, main.axes)) ?? main;
      const isSecond = plot && !equal(plot.axes, base.axes);
      if (!own || !plot?.axes || isSecond === secondary || own.owner !== undefined) continue;
      if (secondary && series.every((one) => one.plot === plot.id || !plots.some((other) => other.id === one.plot && equal(other.axes, base.axes))) && series.filter((one) => one.plot === plot.id).length === 1) continue; // something has to stay on the first ones
      const { id: _, axes: __, labels: ___, ...shape } = plot, other = secondary ? plots.find(({ axes }) => axes && !equal(axes, base.axes)) : base;
      if (other && standing(other) !== standing(plot)) continue;
      draft.set([...at, 'series', index, 'plot'], plotFor(draft, at, shape, other ? other.axes! : secondAxes(draft, at, pair(base.axes)), () => false));
    }
    tidy(draft, at);
    followLegend(draft, at, chart);
  });
}
