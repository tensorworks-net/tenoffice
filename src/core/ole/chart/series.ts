// The series of a chart, and what each makes of its points. Trend lines and error bars are series too, that name the one
// they belong to.
import type { BarShape, ChartData, DataPoint, DataValue, ErrorBars, Series, Trendline } from '../../chart/model.ts';
import { C, allInside, inside, type Node } from './records.ts';
import { DRAWN, invertsNegative, readLook, readMarker, readPicture } from './looks.ts';
import { newerLook } from './newer.ts';
import { readAttached, type TextNeeds } from './titles.ts';

export interface SeriesParts {
  readonly node: Node;
  readonly position: number;               // among all in the file
  readonly group: number;                  // the plot, by its number
  readonly series: Omit<Series, 'plot'>;
  readonly trends: readonly number[];      // the positions of its trend lines, which are series too
  readonly isNewer: boolean;               // so that what it does not say is as it is today
}

export const WHOLE = 0xffff;
export const NAME = 0, VALUES = 1, CATEGORIES = 2, SIZES = 3; // what data is of

// The cached cells, by what they are of and the position of the series.
export type Cache = (kind: number, series: number) => readonly DataValue[];

// What a plot says of all its series holds where they have no such record themselves.
const SHARED: ReadonlySet<number> = new Set([C.LineFormat, C.AreaFormat, C.PieFormat, C.MarkerFormat, C.SerFmt, C.AttachedLabel]);
const withShared = (own: Node | undefined, all: Node | undefined): Node | undefined => (own && all
  ? { ...own, children: [...own.children, ...all.children.filter(({ type }) => SHARED.has(type) && !inside(own, type))] }
  : own ?? all);

export const isAreaPlot = (format: Node | undefined): boolean => (inside(format, C.Area) ?? inside(format, C.RadarArea)) !== undefined;

// `plots` are the formats of the plots by their number.
export function readSeries(nodes: readonly Node[], plots: readonly Node[], needs: TextNeeds, cache: Cache): SeriesParts[] {
  const parts = nodes.map((node, position) => ({ node, position, parent: inside(node, C.SerParent)?.data().u16() })), numbers = new Set<number>();
  return parts.flatMap(({ node, position, parent }): SeriesParts[] => {
    if (parent !== undefined) return [];
    const own = parts.filter((one) => one.parent === position + 1);
    const trends = own.filter((one) => inside(one.node, C.SerAuxTrend));
    const trendlines = trends.map((one) => readTrend(one.node, inside(one.node, C.SerAuxTrend)!, needs));
    const errorBars = joinBars(own.flatMap((one) => {
      const bars = inside(one.node, C.SerAuxErrBar);
      return bars ? [readBars(one.node, bars, needs, (kind) => cache(kind, one.position))] : [];
    }));
    const group = inside(node, C.SerToCrt)?.data().u16() ?? 0, formats = allInside(node, C.DataFormat);
    const said = formats.find((one) => one.data().u16() === WHOLE), whole = withShared(said, inside(plots[group], C.DataFormat));
    const points: Record<number, DataPoint> = {};
    for (const one of formats) {
      const point = readPoint(one, needs), at = one.data().u16(), isAutomatic = !needs.newer && inside(one, C.LineFormat) !== undefined;
      if (at !== WHOLE && (isAutomatic || Object.keys(point).length)) points[at] = point;
    }
    const data = (kind: number): ChartData | undefined => {
      const found = allInside(node, C.BRAI).find((one) => one.data().u8() === kind), read = found && needs.data(found);
      const seen = kind === NAME ? nameOf(node, needs) : cache(kind, position), values = seen.length ? seen : read?.values ?? [];
      const count = kind === VALUES && values.length ? node.data().skip(6).u16() : 0;
      return read?.formula || values.length ? { ...read, values: filledUp(values, count) } : undefined;
    };
    const name = data(NAME), values = data(VALUES), categories = data(CATEGORIES), sizes = data(SIZES);
    const looks = whole ? readPoint(whole, needs) : {}, attached = readAttached(whole, isAreaPlot(plots[group])), { usualFont } = needs;
    // The specification takes this number for the order of the series. That is the order they are in, though, and the
    // number is what automatic colors go by: it stays with a series that is moved.
    const number = said?.data().skip(4).u16() ?? position, index = numbers.has(number) ? position : number;
    numbers.add(index);
    const smooth = whole && inside(whole, C.SerFmt), shape = readShape(whole);
    const series: Omit<Series, 'plot'> = {
      index, ...(name && { name }), ...(categories && { categories }), ...(values && { values }),
      ...(sizes && { sizes }), ...looks, ...(shape && { shape }),
      ...(smooth && smooth.data().u16() & 1 && { smooth: true }), ...(Object.keys(points).length && { points }),
      ...(attached && { labels: { ...attached, ...(usualFont && { font: usualFont }) } }),
      ...(trendlines.length && { trendlines }), ...(errorBars.length && { errorBars }),
    };
    return [{
      node, position, group, series, trends: trends.map((one) => one.position), isNewer: newerLook(said, needs.newer) !== undefined,
    }];
  });
}

// Empty cells behind the last value have a place all the same.
const filledUp = (values: readonly DataValue[], count: number): readonly DataValue[] =>
  (values.length < count ? [...values, ...Array.from({ length: count - values.length }, () => null)] : values);

// The name that was typed in or last seen in the cell.
function nameOf(node: Node, needs: TextNeeds): readonly DataValue[] {
  const at = node.children.findIndex(({ type }) => type === C.BRAI), next = node.children[at + 1];
  if (next?.type !== C.SeriesText) return [];
  const text = needs.text.short(next.data().skip(2));
  return text ? [text] : [];
}

function readPoint(node: Node, needs: TextNeeds): DataPoint {
  const marker = readMarker(node, needs), pie = inside(node, C.PieFormat)?.data().i16() ?? 0, picture = readPicture(node);
  const flags = inside(node, C.SerFmt)?.data().u16() ?? 0;
  return {
    ...readLook(node, needs), ...(marker && { marker }), ...(pie > 0 && { explosion: pie }),
    ...(invertsNegative(node) && { invertIfNegative: true }), ...(picture && { picture }), ...(flags & 2 && { bubble3D: true }),
  };
}

// Of plots that have none, a marker is said all the same.
export const withoutMarkers = ({ marker: _, points, ...series }: Omit<Series, 'plot'>): Omit<Series, 'plot'> => ({
  ...series,
  ...(points && { points: Object.fromEntries(Object.entries(points).map(([at, { marker: __, ...point }]) => [at, point])) }),
});

export const SHAPES: readonly (readonly BarShape[])[] = [['box', 'pyramid', 'pyramidToMax'], ['cylinder', 'cone', 'coneToMax']];

export function readShape(node: Node | undefined): BarShape | undefined {
  const found = inside(node, C.Chart3DBarShape)?.data(), base = found?.u8(), taper = found?.u8() ?? 0;
  const shape = base === undefined ? undefined : SHAPES[base]?.[taper];
  return shape === 'box' ? undefined : shape;
}

export const TRENDS = ['polynomial', 'exponential', 'logarithmic', 'power', 'movingAverage'] as const;

function readTrend(node: Node, trend: Node, needs: TextNeeds): Trendline {
  const reader = trend.data(), kind = TRENDS[reader.u8()] ?? 'polynomial', order = reader.u8();
  const hasIntercept = trend.data().skip(8).u16() !== 0xffff, intercept = reader.f64();
  const showEquation = reader.u8() !== 0, showRSquared = reader.u8() !== 0, forward = reader.f64(), backward = reader.f64();
  const name = nameOf(node, needs)[0], format = inside(node, C.DataFormat);
  const type = kind === 'polynomial' && order <= 1 ? 'linear' : kind;
  return {
    type, ...(typeof name === 'string' && { name }), ...(type === 'polynomial' && { order }),
    ...(type === 'movingAverage' && { period: order }), ...(forward > 0 && { forward }), ...(backward > 0 && { backward }),
    ...(hasIntercept && Number.isFinite(intercept) && { intercept }), ...(showEquation && { showEquation }),
    ...(showRSquared && { showRSquared }), ...readLook(format, needs, { line: DRAWN }),
  };
}

export const AMOUNTS = [undefined, 'percentage', 'fixed', 'deviation', 'custom', 'error'] as const;

// Amounts are in cells, or else among the values the chart was drawn from: where those of a point are of the same direction.
function readBars(node: Node, bars: Node, needs: TextNeeds, cache: (kind: number) => readonly DataValue[]): ErrorBars {
  const reader = bars.data(), direction = reader.u8(), amount = AMOUNTS[reader.u8()] ?? 'fixed', hasCap = reader.u8() !== 0;
  const value = reader.skip(1).f64(), isMinus = direction === 2 || direction === 4, kind = direction <= 2 ? CATEGORIES : VALUES;
  const cells = allInside(node, C.BRAI).find((one) => one.data().u8() === kind), values = cache(kind);
  const data = { ...(cells && needs.data(cells)), values };
  const side = isMinus ? 'minus' : 'plus';
  return {
    direction: direction <= 2 ? 'x' : 'y', type: side, amount, ...(amount !== 'custom' && amount !== 'error' && { value }),
    ...(amount === 'custom' && (data.formula || values.length) && { [side]: data }), ...(!hasCap && { noEndCap: true }),
    ...readLook(inside(node, C.DataFormat), needs, { line: DRAWN }),
  };
}

// Each direction has a series of its own. Excel makes them one that looks like the second.
function joinBars(all: readonly ErrorBars[]): ErrorBars[] {
  return (['x', 'y'] as const).flatMap((direction) => {
    const [first, second] = all.filter((one) => one.direction === direction);
    if (!first || !second || first.type === second.type) return first ? [first] : [];
    return [{ ...second, ...(first.plus && { plus: first.plus }), ...(first.minus && { minus: first.minus }), type: 'both' }];
  });
}
