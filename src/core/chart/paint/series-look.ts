// The look of a series and of its single points: the point's own, over the series', over the automatic one.
import type { Line, ShapeLook } from '../../drawing/model.ts';
import type { Item, PathCommand, PathData } from '../../paint/scene.ts';
import type { Marker, MarkerShape, MarkerSymbol, PlotType, Series } from '../model.ts';
import { AUTOMATIC_SYMBOLS } from './automatic.ts';
import type { PlotView, PointView, SeriesView } from './data.ts';
import type { ChartElement } from './elements.ts';
import { combine, draw, type Kit } from './look.ts';
import { stepOf, STEP_COLORS } from './newer.ts';

const ROUND: ReadonlySet<PlotType> = new Set<PlotType>(['pie', 'doughnut', 'ofPie']);
export const isRound = ({ plot }: PlotView): boolean => ROUND.has(plot.type);

// Whether each point has a color of its own.
export const isVaried = (view: PlotView): boolean => (view.plot.varyColors ?? false) && (isRound(view) || view.series.length === 1);

// Which automatic color a series or point gets, and of how many. A damaged file can say any number for a series, also one below 0.
export function colorPlace(view: SeriesView, point: number | undefined, { chart }: Kit): readonly [index: number, count: number] {
  if (view.plot.plot.type === 'waterfall') return [point === undefined ? 0 : stepOf(view.series, point), STEP_COLORS];
  if (point !== undefined && isVaried(view.plot)) return [point, view.plot.categories.count];
  const placeOf = ({ index }: Series): number => Math.abs(Math.trunc(index));
  return [placeOf(view.series), Math.max(...chart.series.map(placeOf)) + 1];
}

const own = ({ series }: SeriesView, point: number | undefined): readonly (ShapeLook | undefined)[] => [series, point === undefined ? undefined : series.points?.[point]];

// What Office draws around white bars that would have no line.
const OUTLINE: Line = { width: 0.75, fill: { type: 'solid', color: { rgb: '000000' } } };
const isSeen = (line: Line | undefined): boolean => line?.fill !== undefined && line.fill.type !== 'none';

const BETWEEN_BINS: Line = { width: 0.75, fill: { type: 'solid', color: { theme: 'bg1' } } };

// Most points look like their series: those share one look.
export function fillLook(view: SeriesView, point: number | undefined, kit: Kit, negative = false): ShapeLook {
  const { points, invertIfNegative } = view.series;
  if (point === undefined || points?.[point] || (negative && invertIfNegative) || isVaried(view.plot) || view.plot.plot.type === 'waterfall') return ownFill(view, point, kit, negative);
  let look = shared.get(view);
  if (!look) shared.set(view, look = ownFill(view, undefined, kit, false));
  return look;
}
const shared = new WeakMap<SeriesView, ShapeLook>(); // views are made for one painting

function ownFill(view: SeriesView, point: number | undefined, kit: Kit, negative: boolean): ShapeLook {
  const automatic = kit.auto.filled(...colorPlace(view, point, kit), view.plot.plot.threeD);
  const look = own(view, point).reduce(combine, view.plot.plot.type === 'histogram' ? { ...automatic, line: BETWEEN_BINS } : automatic);
  const { series } = view, single = point === undefined ? undefined : series.points?.[point];
  if (!negative || !(single?.invertIfNegative ?? series.invertIfNegative)) return look;
  if (look.fill && look.fill.type !== 'solid') return look;
  const color = single?.invertedColor ?? series.invertedColor;
  return { ...look, fill: { type: 'solid', color: color ?? { rgb: 'FFFFFF' } }, ...(!color && !isSeen(look.line) && { line: OUTLINE }) };
}

export const lineLook = (view: SeriesView, point: number | undefined, kit: Kit): ShapeLook =>
  own(view, point).reduce(combine, kit.auto.line(...colorPlace(view, point, kit)));

// ---- markers ----

export interface MarkerView {
  readonly symbol: Exclude<MarkerSymbol, 'auto' | 'none'> | MarkerShape;
  readonly size: number;
  readonly look: ShapeLook;
}

const USUAL_SIZE = 7, SIZE = 5, LARGEST = 72; // points

// An automatic marker goes by the width of the series' line, seen or not. In PowerPoint's pictures it has 7 points at a line of
// three pixels, 11 at five and 17 at eight. What it does with thinner lines is not known: no less than the size that is written.
function automaticSize(view: SeriesView, kit: Kit): number {
  let size = sizes.get(view);
  if (size === undefined) {
    const { width } = lineLook(view, undefined, kit).line ?? {};
    sizes.set(view, size = width === undefined ? USUAL_SIZE : Math.min(LARGEST, Math.max(SIZE, Math.round((width / 0.75) * 2) + 1)));
  }
  return size;
}
const sizes = new WeakMap<SeriesView, number>();

export function markerOf(view: SeriesView, point: number | undefined, kit: Kit): MarkerView | undefined {
  if (point === undefined || view.series.points?.[point]?.marker || isVaried(view.plot)) return ownMarker(view, point, kit);
  let marker = markers.get(view);
  if (!marker) markers.set(view, marker = { shared: ownMarker(view, undefined, kit) });
  return marker.shared;
}
// How large the marker of a point would be, whether it has one or not.
export const markerSize = (view: SeriesView, { index }: PointView, kit: Kit): number => sizeOf(view, view.series.points?.[index]?.marker, kit);

function sizeOf(view: SeriesView, single: Marker | undefined, kit: Kit): number {
  const { size, symbol = 'auto' } = view.series.marker ?? {};
  return single?.size ?? size ?? (symbol === 'auto' ? automaticSize(view, kit) : symbol === 'none' ? USUAL_SIZE : SIZE);
}

const markers = new WeakMap<SeriesView, { readonly shared: MarkerView | undefined }>();

function ownMarker(view: SeriesView, point: number | undefined, kit: Kit): MarkerView | undefined {
  const { series, plot: { plot } } = view, single = point === undefined ? undefined : series.points?.[point]?.marker;
  const wanted = single?.symbol ?? series.marker?.symbol ?? (hasMarkers(plot) ? 'auto' : 'none');
  if (wanted === 'none') return undefined;
  const symbol = wanted === 'auto' ? AUTOMATIC_SYMBOLS[series.index % AUTOMATIC_SYMBOLS.length]! : (single?.symbol ? single : series.marker)?.shape ?? wanted;
  const looks: readonly (Marker | undefined)[] = [series.marker, single];
  return { symbol, size: sizeOf(view, single, kit), look: looks.reduce<ShapeLook>(combine, kit.auto.marker(...colorPlace(view, point, kit))) };
}

function hasMarkers({ type, markers, radarStyle, scatterStyle }: PlotView['plot']): boolean {
  if (type === 'scatter') return scatterStyle !== 'line' && scatterStyle !== 'smooth' && scatterStyle !== 'none';
  if (type === 'radar') return radarStyle === 'marker';
  return markers ?? false;
}

// Symbols that are only lines are drawn in the marker's line.
const OPEN: ReadonlySet<MarkerView['symbol']> = new Set<MarkerView['symbol']>(['x', 'star', 'plus', 'asterisk']);

function symbolPath(symbol: MarkerView['symbol'], x: number, y: number, size: number): PathData {
  const r = size / 2, line = (dx: number, dy: number): PathCommand[] => [['M', x - dx, y - dy], ['L', x + dx, y + dy]];
  const shape = (...points: readonly (readonly [number, number])[]): PathCommand[] =>
    [...points.map(([dx, dy], i): PathCommand => [i ? 'L' : 'M', x + dx * r, y + dy * r]), ['Z']];
  switch (symbol) {
    case 'circle': return circle(x, y, r);
    case 'diamond': return shape([0, -1], [1, 0], [0, 1], [-1, 0]);
    case 'triangle': return shape([0, -1], [1, 1], [-1, 1]);
    case 'x': return [...line(r, r), ...line(r, -r)];
    case 'star': return [...line(r, r), ...line(r, -r), ...line(0, r)];
    case 'plus': return [...line(r, 0), ...line(0, r)];
    case 'arrowDown': return shape([-1, -1], [1, -1], [0, 1]);
    case 'arrowRight': return shape([-1, -1], [1, 0], [-1, 1]);
    case 'arrowLeft': return shape([1, -1], [1, 1], [-1, 0]);
    case 'bowTie': return shape([-1, -1], [1, 1], [1, -1], [-1, 1]);
    case 'hourglass': return shape([-1, -1], [1, -1], [-1, 1], [1, 1]);
    case 'asterisk': return [...line(r, r), ...line(r, -r), ...line(0, r), ...line(r, 0)];
    case 'verticalBar': return shape([-0.2, -1], [0.2, -1], [0.2, 1], [-0.2, 1]);
    case 'dash': return shape([-1, -0.2], [1, -0.2], [1, 0.2], [-1, 0.2]);
    case 'dot': return shape([0, -0.2], [1, -0.2], [1, 0.2], [0, 0.2]);
    default: return shape([-1, -1], [1, -1], [1, 1], [-1, 1]);
  }
}

const KAPPA = 0.5522847498;
export const ellipse = (x: number, y: number, rx: number, ry: number): PathCommand[] => [
  ['M', x + rx, y],
  ['C', x + rx, y + KAPPA * ry, x + KAPPA * rx, y + ry, x, y + ry],
  ['C', x - KAPPA * rx, y + ry, x - rx, y + KAPPA * ry, x - rx, y],
  ['C', x - rx, y - KAPPA * ry, x - KAPPA * rx, y - ry, x, y - ry],
  ['C', x + KAPPA * rx, y - ry, x + rx, y - KAPPA * ry, x + rx, y],
  ['Z'],
];
export const circle = (x: number, y: number, r: number): PathCommand[] => ellipse(x, y, r, r);

export function drawMarker(kit: Kit, { symbol, size, look }: MarkerView, x: number, y: number, source?: ChartElement): Item[] {
  const half = size / 2;
  return draw(kit, symbolPath(symbol, x, y, size), look, {
    box: { x: x - half, y: y - half, width: size, height: size }, fill: !OPEN.has(symbol), ...(source && { source }),
  });
}
