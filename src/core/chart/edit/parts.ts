// The parts of a chart: titles, axes, gridlines, legend, labels, trendlines, error bars, the data table, and the options of
// plots and series. A change names only what is new; null makes it automatic again. What is added looks as in new charts.
import type { Edit, Path } from '../../document/op.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import { entryOf } from '../../entries.ts';
import { isParagraph, paragraph, plainText, type RichText } from '../../text/text.ts';
import { FAINT, gray, SMALL, solid, TITLE, WHITE } from '../create.ts';
import type {
  Axis, Chart, ChartData, ChartLook, ChartTitle, DataLabels, DataTable, DisplayUnits, ErrorBars, LabelLook, Legend, Plot, PlotType, Series, TextLook, Trendline, UpDownBars, View3D,
} from '../model.ts';
import { isNewer } from '../paint/newer.ts';
import { colorOf } from './colors.ts';
import { chosen, onChart, orNothing, type Change, type ChartSelection } from './context.ts';
import { pathOf } from './elements.ts';
import { automaticColor, dropFromPoints, dropLabels, ownLabel, paintSeries, removePart } from './format.ts';
import { canStand } from '../label-places.ts';
import { canErr, canTrend } from './kind.ts';
import { isLined, isVaried, paintPoints } from './points.ts';
import { followLegend } from './series.ts';

type Looks = keyof ChartLook | keyof TextLook;
const LINES: ChartLook = { line: { width: 0.75, cap: 'flat', join: 'round', fill: solid(gray(0.65)) } };
const isModern = ({ plots }: Chart): boolean => plots.some(isNewer); // these look right by themselves
const looking = <T extends object>(chart: Chart, look: T): T | object => (isModern(chart) ? {} : look);
const between = (value: number, [least, most]: readonly [number, number]): number => Math.min(Math.max(value, least), most);

// ---- titles ----

// The title of the chart, or that of the selected axis. Without a text it is taken away; an empty text leaves an automatic one,
// which is the name of the only series. What is said goes on in the letters that the old title began with.
export function setTitle(document: unknown, selection: ChartSelection, text: string | RichText | undefined, more: Change<Pick<ChartTitle, 'overlay' | 'source'>> = {}): Edit<ChartSelection> {
  const { element } = selection, axis = element && 'axis' in element && element.element !== 'axisUnits' ? element.axis : undefined, isUnits = element?.element === 'axisUnits';
  const part = isUnits ? element : axis === undefined ? { element: 'title' } as const : { element: 'axisTitle', axis } as const;
  if (text === undefined) return onChart(document, selection, (draft) => draft.add(removePart(document, { ...selection, element: part }).ops));
  return onChart(document, selection, (draft, at, chart) => {
    const path = pathOf(chart, part);
    if (!path || (isUnits && !draft.get([...at, ...path.slice(0, -1)]))) return;
    const place = [...at, ...path], old = draft.get<ChartTitle>(place);
    if (!old) draft.set(place, looking(chart, axis === undefined && !isUnits ? { font: TITLE } : { font: { ...SMALL, size: 10 } }));
    if (typeof text !== 'string' || !text || !old?.text || plainText(old.text) !== text) draft.patch(place, { text: typeof text === 'string' ? saidLike(text, old?.text) : text, source: undefined });
    draft.patch(place, orNothing(more));
    if (part.element === 'title') draft.set([...at, 'noAutoTitle'], undefined);
    return part;
  });
}

// In the letters that the old text begins with.
function saidLike(text: string, old: RichText | undefined): RichText | undefined {
  const first = old?.blocks.find(isParagraph), [run] = first?.content ?? [];
  return text === '' ? undefined : { blocks: text.split('\n').map((line) => paragraph(run ? [{ text: line, props: run.props }] : line, first?.props)) };
}

// ---- axes ----

export type AxisChange = Change<Omit<Axis, 'id' | 'crosses' | 'crossesAt' | 'majorGridlines' | 'minorGridlines' | 'title' | 'displayUnits' | Looks>> & { readonly displayUnits?: DisplayUnits['unit'] | null };

const positive = (value: number | null | undefined): boolean => value === null || value === undefined || (Number.isFinite(value) && value > 0);

// Scale, units, number format, ticks, labels, direction. An axis is `hidden` when it is taken away.
export function setAxis(document: unknown, selection: ChartSelection, id: string, change: AxisChange): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const place = chart.axes.findIndex((axis) => axis.id === id), axis = chart.axes[place], path = [...at, 'axes', place];
    if (!axis || !positive(change.majorUnit) || !positive(change.minorUnit)) return;
    const { displayUnits, logBase, betweenCategories, ...plain } = change;
    // Office asks for it with the categories; the file has it with the values.
    const values = axis.type === 'value' ? place : acrossFrom(chart, id);
    if (betweenCategories !== undefined && chart.axes[values]?.type === 'value') draft.set([...at, 'axes', values, 'betweenCategories'], betweenCategories ?? undefined);
    draft.patch(path, orNothing(plain.hidden === false ? { ...plain, hidden: null } : plain));
    if (plain.format !== undefined && plain.formatLinked === undefined) draft.set([...path, 'formatLinked'], plain.format === null ? true : undefined);
    if (plain.type !== undefined && plain.auto === undefined) draft.set([...path, 'auto'], undefined); // said by hand
    if (logBase !== undefined) draft.set([...path, 'logBase'], logBase === null ? undefined : between(logBase, [2, 1000]));
    const now = draft.get<Axis>(path)!;
    // The end that was not named gives way; a logarithmic scale has no zero.
    if (now.logBase !== undefined) for (const end of ['min', 'max'] as const) if ((now[end] ?? 1) <= 0) draft.set([...path, end], undefined);
    if (now.min !== undefined && now.max !== undefined && now.min >= now.max) draft.set([...path, plain.min === undefined || plain.min === null ? 'min' : 'max'], undefined);
    if (displayUnits === null) draft.set([...path, 'displayUnits'], undefined);
    else if (displayUnits !== undefined) { if (axis.displayUnits) draft.set([...path, 'displayUnits', 'unit'], displayUnits); else draft.set([...path, 'displayUnits'], { unit: displayUnits, label: looking(chart, { font: { ...SMALL, size: 10 } }) }); }
  });
}

// Where the other axis crosses this one: at a value, at an end, or by itself. (The file has it with the other axis.)
export const setCrossing = (document: unknown, selection: ChartSelection, id: string, at: Exclude<Axis['crossesAt'], undefined>): Edit<ChartSelection> => onChart(document, selection, (draft, path, chart) => {
  const other = acrossFrom(chart, id);
  if (other >= 0) draft.set([...path, 'axes', other, 'crossesAt'], at === 'auto' ? undefined : at);
});

// The place of the axis that crosses this one.
function acrossFrom({ axes, plots }: Chart, id: string): number {
  const pair = plots.find(({ axes: own }) => own?.includes(id))?.axes;
  return axes.findIndex((axis) => axis.crosses === id && axis.type !== 'series' && (!pair || pair.includes(axis.id)));
}

export const setGridlines = (document: unknown, selection: ChartSelection, id: string, { major, minor }: { readonly major?: boolean; readonly minor?: boolean }): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  const place = chart.axes.findIndex((axis) => axis.id === id);
  if (place < 0) return;
  for (const [key, wanted, look] of [['majorGridlines', major, FAINT], ['minorGridlines', minor, { line: { ...FAINT.line, fill: solid(gray(0.05)) } }]] as const) {
    if (wanted !== undefined && wanted !== Boolean(chart.axes[place]![key])) draft.set([...at, 'axes', place, key], wanted ? looking(chart, look) : undefined);
  }
});

// ---- legend and data table ----

// null takes it away. At another side it goes where it goes by itself.
export const setLegend = (document: unknown, selection: ChartSelection, change: Change<Omit<Legend, 'entries' | Looks>> | null): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  if (!change) return draft.set([...at, 'legend'], undefined);
  if (!chart.legend) return draft.set([...at, 'legend'], { ...(isModern(chart) ? { position: 'top' } : { position: 'bottom', font: SMALL }), ...Object.fromEntries(Object.entries(change).filter(([, value]) => value !== null)) });
  draft.patch([...at, 'legend'], { ...(change.position !== undefined && { layout: undefined }), ...orNothing(change) });
});

export const showEntry = (document: unknown, selection: ChartSelection, entry: number, shown: boolean): Edit<ChartSelection> => onChart(document, selection, (draft, at, { legend }) => {
  if (legend) draft.set([...at, 'legend', 'entries', entry, 'hidden'], shown ? undefined : true);
});

const TABULATED: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'line', 'area', 'stock']);
export const canTabulate = ({ type }: Plot): boolean => TABULATED.has(type);
export const setDataTable = (document: unknown, selection: ChartSelection, change: Change<Omit<DataTable, Looks>> | null): Edit<ChartSelection> => onChart(document, selection, (draft, at, { dataTable, plots }) => {
  if (!change) return draft.set([...at, 'dataTable'], undefined);
  if (!plots.some(canTabulate)) return;
  const said = Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value || undefined])); // what is not to be seen is not said
  if (dataTable) return draft.patch([...at, 'dataTable'], said);
  const all = { horizontalBorder: true, verticalBorder: true, outline: true, keys: true, ...FAINT, font: SMALL, ...said };
  draft.set([...at, 'dataTable'], Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)));
});

// ---- labels ----

export type LabelChange = Change<Omit<LabelLook, Looks>> & Change<Pick<DataLabels, 'leaderLines' | 'range'>>;
const SHOWS = ['showValue', 'showCategory', 'showSeries', 'showPercent', 'showSize', 'showLegendKey', 'showRange'] as const;

// Labels for all of the chart, a series, or one point; null takes them away. Asked for without saying what they show, it is
// the values, or the shares of a pie.
export function setLabels(document: unknown, selection: ChartSelection, change: LabelChange | null): Edit<ChartSelection> {
  const { element } = selection, point = element?.element === 'label' || element?.element === 'series' ? element.point : undefined;
  if (change === null) {
    if (point !== undefined && element && 'series' in element) return onChart(document, selection, (draft) => draft.add(removePart(document, { path: selection.path, element: { element: 'label', series: element.series, point } }).ops));
    return onChart(document, selection, (draft, at, chart) => dropLabels(draft, at, chart, chosen(chart, element)));
  }
  return onChart(document, selection, (draft, at, chart) => {
    for (const index of chosen(chart, element)) {
      const series = chart.series[index]!, plot = chart.plots.find(({ id }) => id === series.plot), path = [...at, 'series', index, 'labels'];
      if (!plot || series.owner !== undefined) continue;
      const { position, leaderLines, range, ...others } = change, rest = { ...others, ...(change.format && change.formatLinked === undefined && { formatLinked: null }) }, right = position === undefined || position === null ? position : canStand(plot, position) ? position : undefined;
      const wanted = { ...rest, ...(right !== undefined && { position: right }) }, inherited = series.labels ?? plot.labels;
      if (point !== undefined) {
        ownLabel(draft, at, chart, index, point);
        draft.patch([...path, 'points', point], { hidden: undefined, ...orNothing(wanted) });
        if (!SHOWS.some((key) => draft.get([...path, 'points', point, key]))) draft.set([...path, 'points', point, 'showValue'], true);
        continue;
      }
      if (!series.labels) draft.set(path, inherited ?? looking(chart, { font: { ...SMALL, color: gray(0.75) } }));
      draft.patch(path, { hidden: undefined, ...orNothing(wanted), ...(leaderLines !== undefined && { leaderLines: leaderLines ?? undefined }), ...(range !== undefined && { range: range ?? undefined }) });
      const now = draft.get<DataLabels>(path)!;
      if (!SHOWS.some((key) => key in change) && !SHOWS.some((key) => now[key])) draft.set([...path, plot.type === 'treemap' || plot.type === 'sunburst' ? 'showCategory' : 'showValue'], true);
      else if (!SHOWS.some((key) => now[key]) && !now.points) { dropLabels(draft, at, chart, [index]); continue; }
      for (const key of Object.keys(now.points ?? {})) draft.patch([...path, 'points', key], Object.fromEntries(Object.keys(orNothing(wanted)).map((name) => [name, undefined])));
    }
  });
}

// What one label says instead of what it would say by itself: a text, which can have fields in it, or what is in a cell. The
// same for the label of a trendline. Without either, it says that again.
export function setLabelText(document: unknown, selection: ChartSelection, text: string | RichText | undefined, source?: ChartData): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const { element } = selection;
    if (element?.element !== 'label' && element?.element !== 'trendlineLabel') return;
    const path = pathOf(chart, element);
    if (!path) return;
    if (element.element === 'label') ownLabel(draft, at, chart, element.series, element.point);
    const old = draft.get<ChartTitle>([...at, ...path])?.text, said = typeof text === 'string' ? saidLike(text, old) : text;
    if (!old || !said || source || typeof text !== 'string' || plainText(old) !== text) draft.patch([...at, ...path], { text: said, source });
    if (element.element === 'label') draft.set([...at, ...path, 'hidden'], undefined);
    else if (said && !draft.get([...at, ...path.slice(0, -1), 'showRSquared'])) draft.set([...at, ...path.slice(0, -1), 'showEquation'], true); // there is no label without
  });
}

// ---- trendlines and error bars ----

// `format` is that of the numbers in its label.
export type TrendlineChange = Change<Omit<Trendline, 'type' | 'label' | Looks>> & { readonly type?: Trendline['type']; readonly format?: string | null };

const fitted = ({ type, order, period, intercept, ...rest }: Trendline): Trendline => ({
  ...rest, type, ...(type === 'polynomial' && { order: between(Math.round(order ?? 2), [2, 6]) }), ...(type === 'movingAverage' && { period: Math.max(2, Math.round(period ?? 2)) }),
  ...(intercept !== undefined && (type === 'linear' || type === 'polynomial' || type === 'exponential') && { intercept }),
});

// Adds one to the selected series, or to all; if it is a trendline that is selected, changes that one.
export function setTrendline(document: unknown, selection: ChartSelection, change: TrendlineChange): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const { element } = selection, old = element?.element === 'trendline' || element?.element === 'trendlineLabel' ? chart.series[element.series]?.trendlines?.[element.index] : undefined;
    const { format, ...own } = change, kept = Object.fromEntries(Object.entries(own).filter(([, value]) => value !== null));
    const number = format === undefined ? {} : { format: format ?? undefined, formatLinked: undefined };
    if (old && element && 'index' in element) {
      const path = [...at, 'series', element.series, 'trendlines', element.index];
      draft.turn(path, fitted({ ...old, ...orNothing(own) } as Trendline));
      if (format !== undefined && (old.label || format !== null)) draft.patch([...path, 'label'], number);
      return undefined;
    }
    let added: ChartSelection['element'];
    for (const index of chosen(chart, element)) {
      const series = chart.series[index]!, plot = chart.plots.find(({ id }) => id === series.plot), { trendlines } = series;
      if (!plot || !canTrend(plot) || series.owner !== undefined) continue;
      const line = fitted({ type: 'linear', line: { width: 1.5, cap: 'round', dash: 'sysDot', fill: solid(colorOf(series) ?? automaticColor(series)) }, ...kept, ...(format && { label: { format } }) } as Trendline), path = [...at, 'series', index, 'trendlines'];
      if (trendlines) draft.insert(path, trendlines.length, [line]);
      else draft.set(path, [line]);
      added = { element: 'trendline', series: index, index: trendlines?.length ?? 0 };
    }
    return element ? added : undefined;
  });
}

export type ErrorBarsChange = Change<Omit<ErrorBars, 'type' | 'amount' | 'direction' | Looks>> & Partial<Pick<ErrorBars, 'type' | 'amount' | 'direction'>>;
const SIDEWAYS: ReadonlySet<PlotType> = new Set<PlotType>(['scatter', 'bubble']);
const USUAL_AMOUNT: Readonly<Partial<Record<ErrorBars['amount'], number>>> = { fixed: 0.1, percentage: 5, deviation: 1 };

// Adds them to the selected series, or to all, or changes them: those selected, or else those of the direction. null takes them away.
export function setErrorBars(document: unknown, selection: ChartSelection, change: ErrorBarsChange | null): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const { element } = selection, single = element?.element === 'errorBars' ? element.index : undefined;
    for (const index of chosen(chart, element)) {
      const series = chart.series[index]!, plot = chart.plots.find(({ id }) => id === series.plot), path = [...at, 'series', index, 'errorBars'];
      if (!change) { draft.set(path, single === undefined || series.errorBars!.length < 2 ? undefined : series.errorBars!.toSpliced(single, 1)); continue; }
      if (!plot || !canErr(plot) || series.owner !== undefined) continue;
      const { direction, ...rest } = change, isTwo = SIDEWAYS.has(plot.type), directions = direction ? [direction] : isTwo && !series.errorBars ? ['y', 'x'] as const : ['y'] as const;
      const given = (bars: ErrorBars): ErrorBars => {
        const next = { ...bars, ...orNothing(rest) } as ErrorBars, isCustom = next.amount === 'custom', usual = USUAL_AMOUNT[next.amount], { value, plus, minus, ...others } = next;
        return { ...others, ...(!isCustom && usual !== undefined && { value: (rest.amount && rest.amount !== bars.amount && rest.value === undefined ? undefined : value) ?? usual }), ...(isCustom && { plus: plus ?? { values: [1] }, minus: minus ?? { values: [1] } }) };
      };
      const old = series.errorBars ?? [];
      const next = single !== undefined ? old.map((bars, i) => (i === single ? given(bars) : bars)) : directions.reduce<readonly ErrorBars[]>((all, wanted) => {
        const place = all.findIndex((bars) => (bars.direction ?? 'y') === wanted);
        return place >= 0 ? all.with(place, given(all[place]!)) : [...all, given({ type: 'both', amount: 'error', ...(isTwo && { direction: wanted }), ...LINES })];
      }, old);
      if (old.length === next.length) draft.turn(path, next);
      else draft.set(path, next);
    }
    return element?.element === 'errorBars' && !change ? { element: 'series', series: element.series } : undefined;
  });
}

// ---- plots, series, the chart ----

const LIMITS: Readonly<Record<string, readonly [number, number]>> = {
  gapWidth: [0, 500], overlap: [-100, 100], gapDepth: [0, 500], firstAngle: [0, 360], holeSize: [1, 90], secondSize: [5, 200], bubbleScale: [0, 300], explosion: [0, 400],
  rotationX: [-90, 90], rotationY: [0, 360], perspective: [0, 240], height: [5, 500], depth: [20, 2000],
};
const inside = (change: object): object => Object.fromEntries(Object.entries(change).map(([key, value]) => [key, typeof value === 'number' && entryOf(LIMITS, key) ? between(value, entryOf(LIMITS, key)!) : value ?? undefined]));

const LINES_OF = ['dropLines', 'highLowLines', 'seriesLines'] as const;
const UP_DOWN: UpDownBars = { gapWidth: 150, up: { fill: WHITE, ...LINES }, down: { fill: solid(gray(0.65)), ...LINES } };

export type PlotChange = Change<Omit<Plot, 'id' | 'type' | 'axes' | 'labels' | 'extra' | 'bands' | 'threeD' | 'horizontal' | 'grouping' | (typeof LINES_OF)[number] | 'upDownBars'>>
  & Readonly<Partial<Record<(typeof LINES_OF)[number] | 'upDownBars', boolean>>>;

// Gaps, overlap, the hole of a doughnut, lines between… for the plot of the selected series, or for all of a type that has such things.
export function setPlot(document: unknown, selection: ChartSelection, change: PlotChange, which?: string): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const { element } = selection, own = which ?? (element && 'plot' in element ? element.plot : element && 'series' in element ? chart.series[element.series]?.plot : undefined);
    for (const [i, plot] of chart.plots.entries()) {
      if (own !== undefined ? plot.id !== own : !fits(plot, change)) continue;
      const path = [...at, 'plots', i], { dropLines, highLowLines, seriesLines, upDownBars, ...plain } = change;
      draft.patch(path, inside(plain));
      if (plain.varyColors !== undefined && !isNewer(plot)) varyPoints(draft, at, chart, plot, plain.varyColors === true);
      for (const [key, wanted] of Object.entries({ dropLines, highLowLines, seriesLines })) if (wanted !== undefined && wanted !== Boolean(plot[key as 'dropLines'])) draft.set([...path, key], wanted ? LINES : undefined);
      if (upDownBars !== undefined && upDownBars !== Boolean(plot.upDownBars)) draft.set([...path, 'upDownBars'], upDownBars ? UP_DOWN : undefined);
      // The newer kinds have the gap with their axis.
      const axis = chart.axes.findIndex(({ id }) => id === plot.axes?.[0]);
      if (typeof change.gapWidth !== 'number' || !isNewer(plot)) continue;
      draft.set([...path, 'gapWidth'], plot.gapWidth);
      if (axis >= 0) draft.set([...at, 'axes', axis, 'gapWidth'], between(change.gapWidth, LIMITS['gapWidth']!) / 100);
    }
  });
}

// A color for each point, or one for all: they are written out, as in new charts.
function varyPoints(draft: Draft<unknown>, at: Path, chart: Chart, plot: Plot, wanted: boolean): void {
  if (isVaried(chart, plot) === (wanted && isVaried(chart, { ...plot, varyColors: true }))) return;
  for (const [i, series] of chart.series.entries()) {
    const path = [...at, 'series', i];
    if (series.plot !== plot.id) continue;
    if (wanted) { paintPoints(draft, path, series, plot, (point) => automaticColor(series, point)); continue; }
    dropFromPoints(draft, [...path, 'points'], isLined(plot) ? { line: { fill: null }, marker: { fill: null, line: null } } : { fill: null });
    if (!colorOf(series)) paintSeries(draft, path, series, plot, automaticColor(series));
  }
}

// What only some kinds of plots have. Others may keep it from what they were before, but show and write nothing of it.
export const OPTIONS: Readonly<Record<string, readonly PlotType[]>> = {
  gapWidth: ['bar', 'ofPie', 'histogram', 'waterfall', 'funnel', 'boxWhisker'], overlap: ['bar'], gapDepth: ['bar', 'line', 'area'], shape: ['bar'], seriesLines: ['bar', 'ofPie'],
  dropLines: ['line', 'area', 'stock'], highLowLines: ['line', 'stock'], upDownBars: ['line', 'stock'], markers: ['line'], smooth: ['line'], scatterStyle: ['scatter'], radarStyle: ['radar'],
  firstAngle: ['pie', 'doughnut'], holeSize: ['doughnut'], second: ['ofPie'], secondSize: ['ofPie'], splitBy: ['ofPie'], splitAt: ['ofPie'], splitPoints: ['ofPie'],
  bubbleScale: ['bubble'], bubble3D: ['bubble'], negativeBubbles: ['bubble'], sizeRepresents: ['bubble'], wireframe: ['surface'],
};
const fits = ({ type }: Plot, change: object): boolean => Object.keys(change).every((key) => entryOf(OPTIONS, key)?.includes(type) ?? true);

export type SeriesChange = Change<Omit<Series, 'plot' | 'index' | 'name' | 'categories' | 'values' | 'sizes' | 'hidden' | 'points' | 'labels' | 'trendlines' | 'errorBars' | 'id' | 'owner' | 'axes' | 'extra' | 'marker' | Looks>>;

// Smooth lines, the shape of bars, slices drawn out, bins, totals of waterfalls… for the selected series or point, or for all.
export const setSeries = (document: unknown, selection: ChartSelection, change: SeriesChange): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  const point = selection.element?.element === 'series' ? selection.element.point : undefined, next = inside(change);
  for (const index of chosen(chart, selection.element)) {
    if (chart.series[index]!.owner !== undefined) continue;
    draft.patch([...at, 'series', index, ...(point === undefined ? [] : ['points', point])], next);
    if (point === undefined) for (const key of Object.keys(chart.series[index]!.points ?? {})) if (change.explosion !== undefined) draft.set([...at, 'series', index, 'points', key, 'explosion'], undefined);
  }
});

export type ChartChange = Change<Pick<Chart, 'blanks' | 'blankErrors' | 'visibleOnly' | 'labelsOverMax' | 'roundedCorners' | 'style'>>;
export const setChart = (document: unknown, selection: ChartSelection, change: ChartChange): Edit<ChartSelection> => onChart(document, selection, (draft, at) => draft.patch(at, orNothing(change)));

// How a chart in three dimensions is turned.
export const setView = (document: unknown, selection: ChartSelection, change: Change<View3D>): Edit<ChartSelection> => onChart(document, selection, (draft, at, { plots }) => {
  if (plots.some(({ threeD, type }) => threeD || type === 'surface')) draft.patch([...at, 'view'], inside(change));
});

// ---- all at once ----

// What a "+" beside the chart, or a quick layout, puts there and takes away.
export interface Elements {
  readonly title?: boolean | 'over';
  readonly axisTitles?: boolean;
  readonly axes?: boolean;
  readonly majorGridlines?: boolean;                // along the axis of values
  readonly minorGridlines?: boolean;
  readonly crossGridlines?: boolean;                // along the axis of categories
  readonly legend?: Legend['position'] | false;
  readonly labels?: boolean | LabelChange;
  readonly dataTable?: boolean;
  readonly errorBars?: boolean;
  readonly trendline?: boolean;
  readonly dropLines?: boolean;
  readonly highLowLines?: boolean;
  readonly upDownBars?: boolean;
}

export function setElements(document: unknown, { path }: ChartSelection, wanted: Elements, words = { chart: 'Chart Title', axis: 'Axis Title' }): Edit<ChartSelection> {
  const all: ChartSelection = { path };
  return onChart(document, all, (draft, at, chart) => {
    const say = (command: (document: unknown) => Edit<ChartSelection>): void => draft.add(command(draft.document).ops), { title, axisTitles, axes, majorGridlines, minorGridlines, crossGridlines, legend, labels, dataTable, errorBars, trendline, ...lines } = wanted;
    const main = chart.plots.find((plot) => plot.axes)?.axes ?? [], shown = chart.axes.filter(({ id, type }) => type !== 'series' && chart.plots.some((plot) => plot.axes?.includes(id)));
    if (title !== undefined && (Boolean(title) !== Boolean(chart.title) || title)) say((now) => setTitle(now, all, title ? (chart.title ? (chart.title.text ?? '') : chart.series.length === 1 ? '' : words.chart) : undefined, title ? { overlay: title === 'over' || null } : {}));
    for (const axis of shown) {
      const own: ChartSelection = { path, element: { element: 'axis', axis: axis.id } };
      if (axisTitles !== undefined && axisTitles !== Boolean(axis.title) && !(axisTitles && axis.hidden)) say((now) => setTitle(now, own, axisTitles ? words.axis : undefined));
      if (axes !== undefined && main.includes(axis.id)) say((now) => setAxis(now, all, axis.id, { hidden: !axes }));
    }
    const major = (id: string | undefined, lines: Parameters<typeof setGridlines>[3]): void => { if (id !== undefined) say((now) => setGridlines(now, all, id, lines)); };
    major(main[1], { ...(majorGridlines !== undefined && { major: majorGridlines }), ...(minorGridlines !== undefined && { minor: minorGridlines }) });
    major(main[0], { ...(crossGridlines !== undefined && { major: crossGridlines }) });
    if (legend !== undefined) say((now) => setLegend(now, all, legend === false ? null : { position: legend }));
    if (labels !== undefined) say((now) => setLabels(now, all, labels === true ? {} : labels || null));
    if (dataTable !== undefined && dataTable !== Boolean(chart.dataTable)) say((now) => setDataTable(now, all, dataTable ? {} : null));
    if (errorBars !== undefined && errorBars !== chart.series.some((series) => series.errorBars)) say((now) => setErrorBars(now, all, errorBars ? {} : null));
    if (trendline && !chart.series.some(({ trendlines }) => trendlines)) say((now) => setTrendline(now, all, {}));
    if (trendline === false) {
      const before = draft.get<Chart>(at)!;
      for (const i of before.series.keys()) draft.set([...at, 'series', i, 'trendlines'], undefined);
      followLegend(draft, at, before);
    }
    if (Object.keys(lines).length) say((now) => setPlot(now, all, lines));
  });
}
