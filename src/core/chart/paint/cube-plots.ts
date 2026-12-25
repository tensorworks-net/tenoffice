// What stands in the space of a 3-D chart: bars, ribbons for lines, areas with a depth, and surfaces. Everything is
// drawn from the back to the front.
import type { Point } from '../../drawing/geometry/path.ts';
import type { Item, Scene } from '../../paint/scene.ts';
import type { PlotType } from '../model.ts';
import type { Arrangement } from './arrange.ts';
import type { Space } from './axes.ts';
import { barsOf, type Bar } from './bars.ts';
import { drawCubeAxes, drawWalls, layoutCube, type Cube, type Row } from './cube.ts';
import { isStackedPlot, type PlotView } from './data.ts';
import { drawLabels, labelsOf, usualPosition, type Mark } from './labels.ts';
import { boundsOf } from './lines.ts';
import { combine, draw, ofLook, segment, tagged, together, type Kit } from './look.ts';
import { turning } from './projection.ts';
import { fillLook } from './series-look.ts';
import { drawBox, drawFace, drawRoundBody, LIGHT, type Body } from './solids.ts';
import { drawSurface } from './surface.ts';

const withoutEffects = ofLook(({ effects: _, ...look }) => look);

type Drawer = (row: Row, cube: Cube, kit: Kit) => Item[];
const DRAWERS: Readonly<Partial<Record<PlotType, Drawer>>> = { bar: drawBars3, line: drawRibbons, area: drawAreas3 };

export const isCube = ({ plot }: PlotView): boolean => Boolean(plot.threeD) && (DRAWERS[plot.type] !== undefined || plot.type === 'surface');

export function drawCube(plots: readonly PlotView[], arrangement: Arrangement, kit: Kit): Scene {
  const cube = layoutCube(plots, arrangement, kit);
  if (!cube) return [];
  const { rows, far, table } = cube, ordered = rows.toSorted((a, b) => (far > 0 ? b.from - a.from : a.from - b.from));
  return [
    ...drawWalls(cube, kit),
    ...plots.filter(({ plot }) => plot.type === 'surface').flatMap((plot) => drawSurface(plot, cube, kit)),
    ...ordered.flatMap((row) => DRAWERS[row.plot.plot.type]?.(row, cube, kit) ?? []),
    ...drawCubeAxes(cube, kit).flatMap(({ items }) => items),
    ...(table?.table.paint(table.plot) ?? []),
    ...drawLabels(ordered.flatMap((row) => marksOf(row, cube)), kit),
  ];
}

const frontOf = ({ from, to }: Row, { far }: Cube): number => (far > 0 ? Math.min(from, to) : Math.max(from, to));

// ---- bars ----

function drawBars3(row: Row, { projection, space }: Cube, kit: Kit): Item[] {
  const { plot } = row, flat = space(plot), { lying, box: { height } } = flat, { eye } = projection, sign = [eye[0] >= 0 ? 1 : -1, eye[1] >= 0 ? -1 : 1] as const;
  // Those that others may stand in front of come first.
  const order = ({ box }: Bar): readonly [number, number] => { const place = [(box.x + box.width / 2) * sign[0], (box.y + box.height / 2) * sign[1]] as const; return lying ? [place[1], place[0]] : place; };
  const ends = tipsOf(plot), stacked = isStackedPlot(plot.plot);
  return barsOf(plot, flat).map((bar) => ({ bar, at: order(bar) })).toSorted((a, b) => (Math.abs(a.at[0] - b.at[0]) > 0.01 ? a.at[0] - b.at[0] : a.at[1] - b.at[1])).flatMap(({ bar: { view, point, box } }) => {
    const shape = view.series.shape ?? plot.plot.shape ?? 'box', pointed = shape.startsWith('cone') || shape.startsWith('pyramid');
    const start = stacked ? point.from : flat.ground, tip = shape.endsWith('ToMax') ? ends.most * Math.sign(point.value || 1) : stacked ? ends.at(point.at, point.value < 0) : point.to;
    const width = (value: number): number => (pointed ? Math.min(1, Math.max(0, 1 - (value - flat.ground) / (tip - flat.ground || 1))) : 1);
    const upwards = lying ? flat.place(0, point.to)[0] >= flat.place(0, start)[0] : flat.place(0, point.to)[1] <= flat.place(0, start)[1];
    const body: Body = {
      low: [box.x, height - box.y - box.height, row.from], high: [box.x + box.width, height - box.y, row.to], lying,
      taper: upwards ? [width(start), width(point.to)] : [width(point.to), width(start)],
    };
    const look = withoutEffects(fillLook(view, point.index, kit, point.value < 0));
    return tagged((shape === 'cylinder' || shape.startsWith('cone') ? drawRoundBody : drawBox)(kit, body, look, projection), { element: 'series', series: view.index, point: point.index });
  });
}

// Where cones and pyramids end: a stack has one tip.
function tipsOf({ series }: PlotView): { readonly most: number; at(category: number, negative: boolean): number } {
  const ends = new Map<number, { up: number; down: number }>();
  let most = 0;
  for (const { points } of series) for (const { at, to } of points) {
    const known = ends.get(at) ?? { up: 0, down: 0 };
    ends.set(at, { up: Math.max(known.up, to), down: Math.min(known.down, to) });
    most = Math.max(most, Math.abs(to));
  }
  return { most, at: (category, negative) => ends.get(category)?.[negative ? 'down' : 'up'] ?? 0 };
}

// ---- lines and areas ----

// A strip between the front and the back of a row, lit by how it lies.
function strip(a: Point, b: Point, { from, to }: Row, { lift }: Cube, look: Parameters<typeof drawFace>[2], kit: Kit): Item[] {
  const corners = [lift(a, from), lift(b, from), lift(b, to), lift(a, to)], slope = Math.atan2(a[1] - b[1], Math.abs(b[0] - a[0]) || 1e-6);
  const seen = turning(corners) * (b[0] >= a[0] ? 1 : -1) < 0; // from above
  return drawFace(kit, corners, look, seen ? LIGHT.top + 0.12 * Math.sin(slope) : LIGHT.below);
}

const inViewOrder = <T extends { readonly at: Point }>(points: readonly T[], { projection: { eye } }: Cube): (readonly [T, T])[] => {
  const pairs = points.slice(1).map((point, i) => [points[i]!, point] as const);
  return eye[0] >= 0 ? pairs : pairs.toReversed();
};

function drawRibbons(row: Row, cube: Cube, kit: Kit): Item[] {
  const { plot } = row, flat = cube.space(plot), drop = plot.plot.dropLines, middle = (row.from + row.to) / 2;
  return plot.series.flatMap((view) => {
    const knots = view.points.map((point) => ({ point, at: flat.place(point.at, point.to) }));
    const look = withoutEffects(fillLook(view, undefined, kit));
    const strips = inViewOrder(knots, cube).flatMap(([a, b]) => (b.point.joined ? strip(a.at, b.at, row, cube, view.series.points?.[b.point.index] ? fillLook(view, b.point.index, kit) : look, kit) : []));
    const drops = drop ? knots.flatMap(({ point, at }) => draw(kit, segment(...cube.lift(at, middle), ...cube.lift(flat.place(point.at, flat.ground), middle)), combine(kit.auto.lines, drop), { fill: false })) : [];
    return [...(drops.length ? [together(drops, { element: 'dropLines', plot: plot.plot.id })] : []), ...tagged(strips, { element: 'series', series: view.index })];
  });
}

function drawAreas3(row: Row, cube: Cube, kit: Kit): Item[] {
  const { plot } = row, flat = cube.space(plot), stacked = isStackedPlot(plot.plot), front = frontOf(row, cube), { projection: { eye }, lift } = cube;
  return plot.series.flatMap((view) => {
    if (!view.points.length) return [];
    const look = withoutEffects(fillLook(view, undefined, kit));
    const top = view.points.map((point) => ({ at: flat.place(point.at, point.to) })), bottom = view.points.map((point) => flat.place(point.at, stacked ? point.from : flat.ground));
    const side = eye[0] >= 0 ? view.points.length - 1 : 0, [high, low] = [top[side]!.at, bottom[side]!];
    return tagged([
      ...inViewOrder(top, cube).flatMap(([a, b]) => strip(a.at, b.at, row, cube, look, kit)),
      ...drawFace(kit, [lift(high, row.from), lift(high, row.to), lift(low, row.to), lift(low, row.from)], look, LIGHT.side),
      ...drawFace(kit, [...top.map(({ at }) => lift(at, front)), ...bottom.toReversed().map((at) => lift(at, front))], look, LIGHT.front),
    ], { element: 'series', series: view.index });
  });
}

// ---- labels ----

function marksOf(row: Row, cube: Cube): Mark[] {
  const { plot } = row, { type } = plot.plot, flat: Space = cube.space(plot), front = frontOf(row, cube), stacked = isStackedPlot(plot.plot);
  if (type === 'surface' || !plot.series.some(labelsOf)) return [];
  if (type === 'bar') {
    return barsOf(plot, flat).map(({ view, point, box: { x, y, width, height } }): Mark => ({
      view, point, usual: stacked ? 'center' : 'outsideEnd', grows: flat.lying ? (point.value < 0 ? 'left' : 'right') : point.value < 0 ? 'down' : 'up',
      box: boundsOf([cube.lift([x, y], front), cube.lift([x + width, y + height], front)]),
    }));
  }
  return plot.series.flatMap((view) => view.points.map((point): Mark => {
    const top = cube.lift(flat.place(point.at, point.to), front), bottom = type === 'area' ? cube.lift(flat.place(point.at, stacked ? point.from : flat.ground), front) : top;
    return { view, point, grows: 'up', usual: usualPosition(view), box: boundsOf([top, bottom]) };
  }));
}
