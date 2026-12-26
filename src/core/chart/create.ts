// Makes a chart from data: the kinds in Excel's gallery, with the looks that new charts have there (gray text, faint
// gridlines, no outlines). These are all written into the chart, so that it looks the same everywhere.
import type { Color } from '../color.ts';
import type { Line, ShapeLook } from '../drawing/model.ts';
import type { CharacterProps } from '../text/properties.ts';
import { richText } from '../text/text.ts';
import type { ChartSource, SourceSeries } from './cells.ts';
import type { Axis, Chart, ChartTitle, DataPoint, Plot, Series, View3D } from './model.ts';
import { showsOne } from './paint/elements.ts';

type PlotShape = Omit<Plot, 'id' | 'axes'>;

interface Kind {
  readonly plot: PlotShape;
  readonly axes?: 'none' | 'xy' | 'depth';  // absent: categories and values
  readonly view?: View3D;
  readonly look?: (color: Color, index: number, count: number) => Partial<Series>; // of a series
  readonly before?: { readonly plot: PlotShape; readonly count: (all: number) => number; readonly look: Kind['look'] }; // the first series are drawn this way
  readonly secondary?: boolean;            // `plot` has axes of its own then
  readonly newer?: Partial<Series>;        // of the kinds since 2016, which look like this by themselves: what their series have
  readonly gap?: number;                   // and between their bars
}

// ---- looks ---- (also of what is added to a chart later)

export const gray = (part: number): Color => ({ theme: 'tx1', changes: [['lumMod', part], ['lumOff', 1 - part]] });
export const solid = (color: Color) => ({ type: 'solid', color }) as const;
export const WHITE = solid({ theme: 'bg1' }), NO_LINE: Line = { fill: { type: 'none' } }, FAINT: ShapeLook = { line: { width: 0.75, cap: 'flat', join: 'round', fill: solid(gray(0.15)) } };
export const SMALL: CharacterProps = { size: 9, bold: false, color: gray(0.65) }, TITLE: CharacterProps = { size: 14, bold: false, color: gray(0.65) };

// The accents, then the same darker, lighter and so on.
const ROUNDS: readonly NonNullable<Color['changes']>[] = [[], [['lumMod', 0.6]], [['lumMod', 0.8], ['lumOff', 0.2]], [['lumMod', 0.8]], [['lumMod', 0.6], ['lumOff', 0.4]], [['lumMod', 0.5]]];
export function seriesColor(index: number): Color {
  const theme = (['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const)[index % 6]!, changes = ROUNDS[Math.floor(index / 6) % ROUNDS.length]!;
  return changes.length ? { theme, changes } : { theme };
}

export const lineOf = (color: Color, width = 2.25): Line => ({ width, cap: 'round', join: 'round', fill: solid(color) });
const dot = (color: Color): Series['marker'] => ({ symbol: 'circle', size: 5, fill: solid(color), line: { width: 0.75, fill: solid(color) } });

const filled: Kind['look'] = (color) => ({ fill: solid(color), line: NO_LINE });
const plain: Kind['look'] = (color) => ({ line: lineOf(color), marker: { symbol: 'none' } });
const marked: Kind['look'] = (color) => ({ line: lineOf(color), marker: dot(color) });
const dotted: Kind['look'] = (color) => ({ line: NO_LINE, marker: dot(color) });
const joined = (smooth: boolean, markers: boolean): Kind['look'] => (color) => ({ line: lineOf(color, 1.5), marker: markers ? dot(color) : { symbol: 'none' }, ...(smooth && { smooth }) });
const bubbles: Kind['look'] = (color) => ({ fill: solid({ ...color, changes: [...(color.changes ?? []), ['alpha', 0.75]] }), line: NO_LINE });
const unseen: Kind['look'] = (color, index, count) => ({
  line: NO_LINE,
  marker: index === count - 1 ? { symbol: 'dot', size: 5, fill: solid(color), line: { width: 0.75, fill: solid(color) } } : { symbol: 'none' },
});

// ---- kinds ----

const RIGHT: View3D = { rotationX: 15, rotationY: 20, rightAngles: true }, FREE: View3D = { rotationX: 15, rotationY: 20, perspective: 30 }, ABOVE: View3D = { rotationX: 90, rotationY: 0, perspective: 0 };
const HIGH_LOW: ShapeLook = { line: { width: 0.75, cap: 'flat', join: 'round', fill: solid(gray(0.75)) } };
const UP_DOWN: Plot['upDownBars'] = {
  gapWidth: 150, up: { fill: WHITE, line: { width: 0.75, fill: solid(gray(0.65)) } }, down: { fill: solid(gray(0.65)), line: { width: 0.75, fill: solid(gray(0.65)) } },
};

const bars = (horizontal: boolean, grouping: NonNullable<Plot['grouping']>): Kind => {
  const piled = grouping !== 'clustered';
  return { plot: { type: 'bar', grouping, gapWidth: piled ? 150 : horizontal ? 182 : 219, overlap: piled ? 100 : horizontal ? 0 : -27, ...(horizontal && { horizontal }) }, look: filled };
};
const bars3D = (horizontal: boolean, grouping: NonNullable<Plot['grouping']>): Kind =>
  ({ plot: { type: 'bar', threeD: true, grouping, gapWidth: 150, ...(horizontal && { horizontal }) }, view: RIGHT, look: filled });
const lines = (grouping: NonNullable<Plot['grouping']>, look: Kind['look']): Kind => ({ plot: { type: 'line', grouping, markers: true }, look });
const areas = (grouping: NonNullable<Plot['grouping']>, threeD = false): Kind =>
  ({ plot: { type: 'area', grouping, ...(threeD && { threeD }) }, look: filled, ...(threeD && { view: grouping === 'standard' ? FREE : RIGHT, ...(grouping === 'standard' && { axes: 'depth' }) }) });
const pie = (plot: Partial<PlotShape>, view?: View3D): Kind => ({ plot: { type: 'pie', varyColors: true, ...plot }, axes: 'none', ...(view && { view }) });
const apart = (second: 'pie' | 'bar'): Kind => pie({ type: 'ofPie', second, gapWidth: 100, secondSize: 75, seriesLines: { line: { width: 0.75, fill: solid(gray(0.35)) } } });
const scatter = (look: Kind['look']): Kind => ({ plot: { type: 'scatter', scatterStyle: 'lineMarker' }, axes: 'xy', look });
const bubble = (bubble3D: boolean): Kind => ({ plot: { type: 'bubble', bubbleScale: 100 }, axes: 'xy', look: (...of) => ({ ...bubbles(...of), ...(bubble3D && { bubble3D }) }) });
const stock = (open: boolean, volume = false): Kind => ({
  plot: { type: 'stock', highLowLines: HIGH_LOW, ...(open && { upDownBars: UP_DOWN }) }, look: unseen,
  ...(volume && { before: { plot: { type: 'bar', grouping: 'clustered', gapWidth: 150 }, count: () => 1, look: filled }, secondary: true }),
});
const surface = (threeD: boolean, wireframe = false): Kind => ({ plot: { type: 'surface', ...(threeD && { threeD }), ...(wireframe && { wireframe }) }, axes: 'depth', view: threeD ? FREE : ABOVE });
const columnsAnd = (plot: PlotShape, look: Kind['look'], secondary = false): Kind =>
  ({ plot, look, before: { plot: { type: 'bar', grouping: 'clustered', gapWidth: 219, overlap: -27 }, count: (all) => Math.ceil(all / 2), look: filled }, ...(secondary && { secondary }) });

export const CHART_KINDS = {
  column: bars(false, 'clustered'), columnStacked: bars(false, 'stacked'), columnPercent: bars(false, 'percentStacked'),
  column3D: bars3D(false, 'clustered'), column3DStacked: bars3D(false, 'stacked'), column3DPercent: bars3D(false, 'percentStacked'),
  column3DInDepth: { ...bars3D(false, 'standard'), axes: 'depth', view: FREE },
  bar: bars(true, 'clustered'), barStacked: bars(true, 'stacked'), barPercent: bars(true, 'percentStacked'),
  bar3D: bars3D(true, 'clustered'), bar3DStacked: bars3D(true, 'stacked'), bar3DPercent: bars3D(true, 'percentStacked'),
  line: lines('standard', plain), lineStacked: lines('stacked', plain), linePercent: lines('percentStacked', plain),
  lineMarkers: lines('standard', marked), lineMarkersStacked: lines('stacked', marked), lineMarkersPercent: lines('percentStacked', marked),
  line3D: { plot: { type: 'line', threeD: true, grouping: 'standard' }, axes: 'depth', view: FREE, look: filled },
  area: areas('standard'), areaStacked: areas('stacked'), areaPercent: areas('percentStacked'),
  area3D: areas('standard', true), area3DStacked: areas('stacked', true), area3DPercent: areas('percentStacked', true),
  pie: pie({ firstAngle: 0 }), pie3D: pie({ threeD: true }, { rotationX: 30, rotationY: 0 }), doughnut: pie({ type: 'doughnut', firstAngle: 0, holeSize: 75 }),
  pieOfPie: apart('pie'), barOfPie: apart('bar'),
  scatter: scatter(dotted), scatterSmoothMarkers: scatter(joined(true, true)), scatterSmooth: scatter(joined(true, false)),
  scatterLinesMarkers: scatter(joined(false, true)), scatterLines: scatter(joined(false, false)),
  bubble: bubble(false), bubble3D: bubble(true),
  stockHighLowClose: stock(false), stockOpenHighLowClose: stock(true), stockVolumeHighLowClose: stock(false, true), stockVolumeOpenHighLowClose: stock(true, true),
  surface: surface(true), surfaceWireframe: surface(true, true), contour: surface(false), contourWireframe: surface(false, true),
  radar: { plot: { type: 'radar', radarStyle: 'marker' }, look: plain }, radarMarkers: { plot: { type: 'radar', radarStyle: 'marker' }, look: marked },
  radarFilled: { plot: { type: 'radar', radarStyle: 'filled' }, look: filled },
  columnLine: columnsAnd({ type: 'line', grouping: 'standard', markers: true }, plain), columnLineSecondary: columnsAnd({ type: 'line', grouping: 'standard', markers: true }, plain, true),
  areaColumn: {
    plot: { type: 'bar', grouping: 'clustered', gapWidth: 150 }, look: filled,
    before: { plot: { type: 'area', grouping: 'stacked' }, count: (all) => Math.ceil(all / 2), look: filled },
  },
  treemap: { plot: { type: 'treemap' }, axes: 'none', newer: { parentLabels: 'overlapping', labels: { showCategory: true } } },
  sunburst: { plot: { type: 'sunburst' }, axes: 'none', newer: { labels: { showCategory: true } } },
  map: { plot: { type: 'map' }, axes: 'none', newer: {} },
  histogram: { plot: { type: 'histogram' }, gap: 0, newer: { bins: { closed: 'right' } } },
  pareto: { plot: { type: 'histogram' }, gap: 0, newer: { aggregate: true } },
  boxWhisker: { plot: { type: 'boxWhisker' }, gap: 1, newer: { quartiles: 'exclusive', meanMarker: true, meanLine: false, innerPoints: false, outliers: true } },
  waterfall: { plot: { type: 'waterfall' }, gap: 0.5, newer: { labels: { showValue: true, position: 'outsideEnd' } } },
  funnel: { plot: { type: 'funnel' }, gap: 0.06, newer: { labels: { showValue: true } } },
} as const satisfies Readonly<Record<string, Kind>>;

export type ChartKind = keyof typeof CHART_KINDS;

// ---- charts ----

export interface CreateOptions {
  readonly title?: string;                 // absent: the name of the series if there is only one
  readonly onSlide?: boolean;              // in larger letters, and the slide is seen behind it
}

interface Surroundings { readonly small: CharacterProps; readonly title: CharacterProps; readonly rest: CharacterProps; readonly area: ShapeLook }
const ON_PAPER: Surroundings = { small: SMALL, title: TITLE, rest: { size: 10 }, area: { fill: WHITE, ...FAINT } };
const ON_SLIDE: Surroundings = { small: { ...SMALL, size: 12 }, title: { ...TITLE, size: 18.6 }, rest: { size: 12 }, area: { fill: { type: 'none' }, line: NO_LINE } };

export function createChart(name: ChartKind, source: ChartSource, { title, onSlide = false }: CreateOptions = {}): Chart {
  const { small, title: large, rest, area } = onSlide ? ON_SLIDE : ON_PAPER;
  const kind: Kind = CHART_KINDS[name], all = source.series.length, first = kind.before ? Math.min(kind.before.count(all), Math.max(all - 1, 1)) : 0;
  const front: Plot = { id: '1', ...kind.plot, ...axesOf(kind, kind.secondary) }, back: Plot | undefined = kind.before && { id: '2', ...kind.before.plot, ...axesOf(kind) };
  const isSingle = showsOne({ plots: [front] }), only = all === 1 || isSingle, isRound = kind.plot.varyColors === true, format = source.series[0]?.values.format;
  const series = source.series.map((found, index): Series => ({
    plot: index < first ? '2' : '1', index, ...dataOf(found, source), ...kind.newer, ...(isSingle && index > 0 && { hidden: true }),
    ...(index < first ? kind.before?.look : kind.look)?.(seriesColor(index), index, all), ...(isRound && { points: slices(found) }),
  }));
  const cumulated: Series[] = name === 'pareto' ? series.map(({ index }) => ({ plot: '2', index: index + all, owner: index, axes: ['3'], line: lineOf(seriesColor(index + all)) })) : [];
  const heading = title ?? (kind.newer && only ? source.series[0]?.name?.values.join(' ') : undefined); // the newer kinds do not take it from there
  const said: ChartTitle = { ...(!kind.newer && { font: large }), ...(heading !== undefined && { text: richText(heading) }) };
  const listed = !only || isRound || name === 'treemap' || name === 'waterfall' || name === 'map' || kind.plot.type === 'surface';
  return {
    plots: [...(back ? [back] : []), front, ...(cumulated.length ? [{ id: '2', type: 'paretoLine', axes: ['1', '3'] } satisfies Plot] : [])],
    series: [...series, ...cumulated],
    axes: axesFor(name, kind, format, small),
    ...(title !== undefined || only ? { title: said } : { noAutoTitle: true }),
    ...(listed && { legend: kind.newer ? { position: name === 'map' ? 'right' : 'top' } : { position: 'bottom', font: small } }),
    ...(kind.view && { view: kind.view }),
    ...(!kind.newer && { area, blanks: 'gap', font: rest }),
  };
}

const dataOf = ({ name, values, categories, sizes }: SourceSeries, source: ChartSource): Partial<Series> => {
  const own = categories ?? source.categories;
  return { ...(name && { name }), ...(own && { categories: own }), values, ...(sizes && { sizes }) };
};

const slices = ({ values: { values } }: SourceSeries): Readonly<Record<number, DataPoint>> =>
  Object.fromEntries(values.map((_, i) => [i, { fill: solid(seriesColor(i)), line: { width: 1.5, fill: WHITE } }]));

// ---- axes ----

const axesOf = ({ axes: which, plot }: Kind, secondary = false): Pick<Plot, 'axes'> =>
  (which === 'none' ? {} : plot.type === 'funnel' ? { axes: ['1'] } : { axes: secondary ? ['3', '4'] : which === 'depth' ? ['1', '2', '3'] : ['1', '2'] });

function axesFor(name: ChartKind, kind: Kind, format: string | undefined, font: CharacterProps): Axis[] {
  if (kind.axes === 'none') return [];
  if (kind.newer) return newerAxes(kind, name === 'pareto');
  const { type, horizontal, grouping } = kind.plot, number = grouping === 'percentStacked' ? '0%' : format ?? 'General';
  const quiet = { font, majorTicks: 'none', minorTicks: 'none', labels: 'nextTo' } as const, linked = { format: number, formatLinked: true };
  const below = horizontal ? 'left' : 'bottom', beside = horizontal ? 'bottom' : 'left';
  const plainValues: Axis = { id: '2', type: 'value', position: beside, crosses: '1', ...quiet, ...linked, line: NO_LINE, ...(kind.axes !== 'xy' && { betweenCategories: type !== 'area' && type !== 'surface' }) };
  const values: Axis = { ...plainValues, majorGridlines: FAINT };
  if (kind.axes === 'xy') return [{ id: '1', type: 'value', position: 'bottom', crosses: '2', ...quiet, ...FAINT, majorGridlines: FAINT }, { ...values, ...FAINT }];
  const categories: Axis = { id: '1', type: 'category', position: below, crosses: '2', auto: true, ...quiet, ...FAINT };
  const third: readonly Axis[] = kind.axes === 'depth' ? [{ id: '3', type: 'series', position: 'bottom', crosses: '1', ...quiet, ...FAINT }]
    : kind.secondary ? [{ ...categories, id: '3', crosses: '4', hidden: true }, { ...plainValues, id: '4', position: 'right', crosses: '3', crossesAt: 'max' }] : [];
  return [categories, values, ...third];
}

function newerAxes({ plot, gap = 0 }: Kind, cumulated: boolean): Axis[] {
  const quiet = { majorTicks: 'none', minorTicks: 'none' } as const, categories: Axis = { id: '1', type: 'category', gapWidth: gap, ...quiet };
  if (plot.type === 'funnel') return [categories];
  return [categories, { id: '2', type: 'value', majorGridlines: {}, ...quiet }, ...(cumulated ? [{ id: '3', type: 'value', min: 0, max: 1, displayUnits: { unit: 'percentage' }, ...quiet } satisfies Axis] : [])];
}
