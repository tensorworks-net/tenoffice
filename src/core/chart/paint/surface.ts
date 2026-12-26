// Surfaces: a net of values over categories and series, in bands of color that follow the axis of values. Seen from
// above it is a contour plot, elsewhere a landscape. Each cell of the net is two triangles, cut where bands meet.
import type { Rgba } from '../../color.ts';
import type { Point } from '../../drawing/geometry/path.ts';
import type { ShapeLook } from '../../drawing/model.ts';
import type { Item } from '../../paint/scene.ts';
import type { Scale } from '../scale.ts';
import { plottingIn, type Arrangement, type Plotting } from './arrange.ts';
import { axisFont, axisFormat, isBetween, type AxisUse } from './axes.ts';
import { axisLabels, axisLine, axisTitles, gridlines, plotBackground } from './axis-paint.ts';
import type { Cube } from './cube.ts';
import type { PlotView } from './data.ts';
import { polygon } from './lines.ts';
import { combine, draw, ofLook, segment, tagged, type Kit } from './look.ts';
import { numberText } from './number.ts';
import { directions, shareOfHeight, type Point3, type Projection } from './projection.ts';
import { lineHeight } from './text.ts';

export interface Band {
  readonly from: number;
  readonly to: number;
  readonly name: string;
  readonly look: ShapeLook;                // of its faces
  readonly line: ShapeLook;                // and of its lines, in a wireframe
}

const WIRE: ShapeLook = { line: { width: 0.75 } };
const MOST_BANDS = 60;
const PLOT_PART = 0.75;                     // about as much of a chart's height is the box and what is around it
const CONTOUR_LINES = 8;                   // a contour has few bands, however large it is: as an axis has that is this many lines long

const useOf = (plot: PlotView): AxisUse | undefined => plot.valueAxis && { axis: plot.valueAxis, vertical: true, x: false, plots: [plot] };

const partOfHeight = (plot: PlotView): number => shareOfHeight(plot.categories.count - (isBetween([plot]) ? 0 : 1), plot.series.length, plot.categories.count);

// The bands are listed in the legend, whose size decides how large the plot is: so their scale does not depend on that.
export const surfaceScale = (plot: PlotView, kit: Kit): Scale | undefined => {
  const use = useOf(plot);
  if (!use) return undefined;
  const font = axisFont(use.axis, kit), share = partOfHeight(plot);
  const length = plot.plot.threeD ? kit.height * share * PLOT_PART : CONTOUR_LINES * lineHeight(font, kit.environment);
  return kit.rules.scaleOf(use, length, font, kit, length);
};

export function bandsOf(plot: PlotView, kit: Kit): Band[] {
  const use = useOf(plot), { ticks } = surfaceScale(plot, kit) ?? { ticks: [] }, count = Math.min(Math.max(ticks.length - 1, 1), MOST_BANDS);
  const text = (value: number): string => numberText(value, use && axisFormat(use), kit.environment, kit.chart.date1904);
  return Array.from({ length: count }, (_, i) => {
    const own = plot.plot.bands?.[i], from = ticks[i] ?? 0, to = ticks[i + 1] ?? from + 1;
    return { from, to, name: `${text(from)}-${text(to)}`, look: combine(kit.auto.filled(i, count, true), own), line: combine(combine(kit.auto.line(i, count), WIRE), own) };
  });
}

interface Corner {
  readonly at: Point;                      // on the page
  readonly value: number;
  readonly category: number;
  readonly row: number;
}
type Net = (category: number, row: number, value: number) => Point;

// The part of a polygon whose values are above, or below, a limit.
function cut(corners: readonly Corner[], limit: number, above: boolean, net: Net): Corner[] {
  const kept: Corner[] = [], isKept = ({ value }: Corner): boolean => (above ? value >= limit : value <= limit);
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    if (isKept(a)) kept.push(a);
    if (isKept(a) === isKept(b) || a.value === b.value || a.value === limit || b.value === limit) return;
    const part = (limit - a.value) / (b.value - a.value), category = a.category + (b.category - a.category) * part, row = a.row + (b.row - a.row) * part;
    kept.push({ value: limit, category, row, at: net(category, row, limit) });
  });
  return kept.length > 2 ? kept : [];
}

type Triangle = readonly [Corner, Corner, Corner];
type Cell = readonly [Corner, Corner, Corner, Corner];
type Cells = readonly Cell[];

// Office cuts a cell along the diagonal that is higher. The half that is nearer comes last.
function trianglesOf([a, b, c, d]: Cell, nearness: (corner: Corner) => number = () => 0): readonly Triangle[] {
  const halves: readonly [Triangle, Triangle] = b.value + d.value > a.value + c.value ? [[a, b, d], [c, b, d]] : [[b, a, c], [d, a, c]]; // each begins with the corner that is its own
  return nearness(halves[0][0]) > nearness(halves[1][0]) ? [halves[1], halves[0]] : halves;
}

// `rightwards` and `backwards` say in which order they are drawn, for the last to be in front.
function cellsOf({ series }: PlotView, net: Net, rightwards: boolean, backwards: boolean): Cells {
  const columns = Math.max(0, ...series.map(({ points }) => points.length));
  const corner = (category: number, row: number): Corner | undefined => {
    const point = series[row]?.points[category];
    return point && { value: point.to, category: point.at, row, at: net(point.at, row, point.to) };
  };
  const steps = (count: number, up: boolean): number[] => Array.from({ length: Math.max(count, 0) }, (_, i) => (up ? i : count - 1 - i));
  return steps(series.length - 1, backwards).flatMap((row) => steps(columns - 1, rightwards).flatMap((category) => {
    const [a, b, c, d] = [corner(category, row), corner(category + 1, row), corner(category + 1, row + 1), corner(category, row + 1)];
    return a && b && c && d ? [[a, b, c, d] as const] : [];
  }));
}

const drawFilled = (cells: Cells, bands: readonly Band[], net: Net, light: (triangle: Triangle) => Light, kit: Kit, nearness?: (corner: Corner) => number): Item[] =>
  cells.flatMap((cell) => trianglesOf(cell, nearness).flatMap((triangle) => {
    const lit = light(triangle), values = triangle.map(({ value }) => value), low = Math.min(...values), high = Math.max(...values), last = bands.length - 1;
    return bands.flatMap((band, i) => {
      if ((band.to < low && i < last) || (band.from > high && i > 0)) return [];
      const above = i && band.from > low ? cut(triangle, band.from, true, net) : triangle, part = i < last && band.to < high ? cut(above, band.to, false, net) : above;
      return part.length ? draw(kit, polygon(part.map(({ at }) => at)), seamless(band.look)).map((item) => inLight(item, lit)) : [];
    });
  }));

// How much of its color a face shows, and how much white shines on it (0–1): measured in PowerPoint's pictures of 70 gray
// triangles, whose brightness this gives to within a hundredth.
type Light = readonly [color: number, white: number];
const AMBIENT = 0.392, DIFFUSE = 0.747, GLOSS = 0.224, GLOSS_POWER = 8;

function lightOn([p, q, r]: readonly [Point3, Point3, Point3], { eye, lamp }: Pick<Projection, 'eye' | 'lamp'>): Light {
  const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
  const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const, on = (other: Point3): number => normal[0] * other[0] + normal[1] * other[1] + normal[2] * other[2];
  const length = (Math.hypot(...normal) || 1) * (on(eye) < 0 ? -1 : 1), by = (other: Point3): number => on(other) / length; // of the side that is seen
  const falling = by(lamp), mirrored = 2 * falling * by(eye) - (lamp[0] * eye[0] + lamp[1] * eye[1] + lamp[2] * eye[2]);
  return falling > 0 ? [AMBIENT + DIFFUSE * falling, GLOSS * Math.max(0, mirrored) ** GLOSS_POWER] : [AMBIENT, 0];
}

function inLight(item: Item, [part, white]: Light): Item {
  if (item.type === 'group') return { ...item, items: item.items.map((one) => inLight(one, [part, white])) };
  if (item.type !== 'path') return item;
  const lit = (color: Rgba): Rgba => [...color.slice(0, 3).map((value) => Math.round(Math.min(255, value * part + 255 * white))), color[3]] as unknown as Rgba;
  const { fill, stroke } = item;
  return { ...item, ...(fill?.type === 'solid' && { fill: { ...fill, color: lit(fill.color) } }), ...(stroke?.paint.type === 'solid' && { stroke: { ...stroke, paint: { ...stroke.paint, color: lit(stroke.paint.color) } } }) };
}

// Neighbors without an outline of their own get one in their color, or the background would shine through.
const seamless = ofLook((look): ShapeLook => {
  if (look.line?.fill && look.line.fill.type !== 'none') return look;
  const color = look.fill?.type === 'solid' ? look.fill.color : look.fill ? undefined : look.style?.fill?.color;
  return color ? { ...look, line: { width: 0.4, fill: { type: 'solid', color }, join: 'round' } } : look;
});

const bandAt = (bands: readonly Band[], value: number): Band => bands.findLast(({ from }) => value >= from) ?? bands[0]!;

// The edges of the cells, each piece in the color of its band.
const drawWires = (cells: Cells, bands: readonly Band[], net: Net, kit: Kit): Item[] => cells.flatMap((corners) => corners.flatMap((a, i) => {
  const b = corners[(i + 1) % corners.length]!, [low, high] = a.value <= b.value ? [a, b] : [b, a];
  const stops = [low.value, ...bands.map(({ from }) => from).filter((from) => from > low.value && from < high.value), high.value];
  const at = (value: number): Point => {
    const part = high.value === low.value ? 0 : (value - low.value) / (high.value - low.value);
    return net(low.category + (high.category - low.category) * part, low.row + (high.row - low.row) * part, value);
  };
  if (low.value === high.value) return draw(kit, segment(...a.at, ...b.at), (bands.findLast(({ from }) => low.value > from) ?? bands[0]!).line, { fill: false }); // on a limit: as the lower band
  return stops.slice(1).flatMap((to, j) => draw(kit, segment(...at(stops[j]!), ...at(to)), bandAt(bands, (stops[j]! + to) / 2).line, { fill: false }));
}));

// Where one band meets the next, in the color of the lower one.
const drawLimits = (cells: Cells, bands: readonly Band[], net: Net, kit: Kit): Item[] => cells.flatMap((cell) => trianglesOf(cell).flatMap((triangle) =>
  bands.slice(1).flatMap((band, i) => {
    const [from, to] = cut(triangle, band.from, true, net).filter(({ value }) => value === band.from);
    return from && to ? draw(kit, segment(...from.at, ...to.at), bands[i]!.line, { fill: false }) : [];
  })));

const tag = (items: readonly Item[], { series }: PlotView): Item[] => tagged(items, series[0] && { element: 'series', series: series[0].index });

// ---- as a landscape ----

export function drawSurface(plot: PlotView, cube: Cube, kit: Kit): Item[] {
  const { projection: { size: [width, height, depth], eye }, far } = cube, space = cube.space(plot), rows = plot.series.length, bands = bandsOf(plot, kit);
  const z = (row: number): number => (cube.depth ? cube.depth.at(row) : rows > 1 ? row / (rows - 1) : 0.5) * depth;
  const net: Net = (category, row, value) => cube.lift(space.place(category, value), z(row));
  const cells = cellsOf(plot, net, (eye[0] >= 0) === (space.category.at(1) >= space.category.at(0)), (far > 0) !== (z(1) >= z(0)));
  if (plot.plot.wireframe) return tag([...drawWires(cells, bands, net, kit), ...drawLimits(cells, bands, net, kit)], plot);
  const place = ({ category, row, value }: Corner): Point3 => [space.category.at(category) * width, space.value.at(value) * height, z(row)];
  const nearness = (corner: Corner): number => { const [x, , back] = place(corner); return x * eye[0] + back * eye[2]; }; // whatever its height
  return tag(drawFilled(cells, bands, net, ([a, b, c]) => lightOn([place(a), place(b), place(c)], cube.projection), kit, nearness), plot);
}

// ---- as a map ----

// It is the box of a landscape seen from above, whose depth goes by the numbers of series and categories.
function inShape(plotting: Plotting, plot: PlotView, kit: Kit): Plotting & { readonly high: number } {
  const { inner } = plotting, high = inner.height * partOfHeight(plot), shape = ((plot.series.length / plot.categories.count) * (kit.chart.view?.depth ?? 100)) / 100;
  if (!kit.rules.isCubeInShape || !(shape > 0) || !Number.isFinite(shape)) return { ...plotting, high };
  const width = Math.min(inner.width, inner.height / shape), height = width * shape;
  return { ...plottingIn({ x: inner.x + (inner.width - width) / 2, y: inner.y + (inner.height - height) / 2, width, height }, [plot], kit), high: (high * width) / inner.width };
}

export function drawContour(plot: PlotView, arrangement: Arrangement, kit: Kit): Item[] {
  if (!plot.categoryAxis) return [];
  const rows = plot.series.length, plotting = inShape(kit.rules.cartesianPlotArea([plot], arrangement, kit), plot, kit), { inner, axes, high } = plotting, bands = bandsOf(plot, kit);
  const across = axes.find(({ view }) => !view.vertical)!.view.scale, up = axes.find(({ view }) => view.vertical)?.view.scale;
  const net: Net = (category, row) => [inner.x + across.at(category) * inner.width, inner.y + (1 - (up ? up.at(row) : rows > 1 ? row / (rows - 1) : 0.5)) * inner.height];
  const cells = cellsOf(plot, net, true, true), values = surfaceScale(plot, kit), above = directions(Math.PI / 2, 0);
  const place = ({ at: [x, y], value }: Corner): Point3 => [x, (values?.at(value) ?? 0) * high, -y];
  return [
    ...plotBackground(inner, kit),
    ...axes.flatMap(({ view }) => gridlines(view, inner, kit)),
    ...axes.flatMap(({ view }) => axisLine(view, inner, kit)),
    ...tag(plot.plot.wireframe ? [...drawWires(cells, bands, net, kit), ...drawLimits(cells, bands, net, kit)] : drawFilled(cells, bands, net, ([a, b, c]) => lightOn([place(a), place(b), place(c)], above), kit), plot),
    ...axes.flatMap(({ view }) => axisLabels(view, inner, kit)),
    ...axes.flatMap((one) => axisTitles(one, plotting, kit)),
  ];
}
