// The space of a 3-D chart: a box with a floor and two walls, axes along its edges, and around it the room that their
// labels take.
import type { Point } from '../../drawing/geometry/path.ts';
import type { ShapeLook } from '../../drawing/model.ts';
import { intersects, union } from '../../paint/bounds.ts';
import type { Item, Rect } from '../../paint/scene.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { Axis, ChartTitle, TickMark } from '../model.ts';
import { categoryScale, largest, type Scale } from '../scale.ts';
import { unitName, within, type Arrangement } from './arrange.ts';
import { categoryLabels, NO_LABELS, type AxisLabels } from './axis-labels.ts';
import { axisFont, axisUses, crossing, groundOf, isBetween, places, seriesNames, spaceOf, tickReach, type AxisUse, type Space } from './axes.ts';
import { slots } from './bars.ts';
import { isStackedPlot, type Categories, type PlotView, type SeriesView } from './data.ts';
import { layoutTable, type TableBox } from './data-table.ts';
import type { ChartElement } from './elements.ts';
import { polygon } from './lines.ts';
import { combine, draw, segment, together, type Kit } from './look.ts';
import { project, shareOfHeight, USUAL_VIEW, type Point3, type Projection } from './projection.ts';
import { surfaceScale } from './surface.ts';
import { lineHeight, paintTurned, textWidth, turnedSize, type Label } from './text.ts';
import { axisTitleFont, moved, paintTitle, titleBox, titleRoom } from './titles.ts';

// Series that share a place in the depth: all of them, or one.
export interface Row {
  readonly plot: PlotView;                 // with only the series of this row
  readonly from: number;                   // in the depth of the box
  readonly to: number;
}

export interface Cube {
  readonly projection: Projection;
  readonly rows: readonly Row[];
  readonly far: number;                    // the depth of the wall at the back,
  readonly wall: number;                   // and the place of the one at the side
  readonly floor: number;                  // how high it is
  readonly depth?: Scale;
  readonly table?: PlacedTable;
  readonly axes: readonly CubeAxis[];
  space(plot: PlotView): Space;            // flat, as seen from the front, from (0, 0) to the box' size
  lift(point: Point, depth: number): Point; // from there onto the page
}

interface PlacedTable {
  readonly table: TableBox;
  readonly plot: Rect;                     // the edge it hangs from
  readonly box: Rect;                      // around all of it
}

interface CubeAxis {
  readonly axis: Axis;
  readonly scale: Scale;
  readonly labels: AxisLabels;
  readonly along: 0 | 1 | 2;
  readonly from: Point3;                   // the edge it lies on
  readonly to: Point3;
}

// ---- how deep it is ----

const DEEPEST = 4, SHALLOWEST = 0.06;      // of the width

const isDeep = ({ plot }: PlotView): boolean => plot.type === 'line' || plot.type === 'surface' || (!isStackedPlot(plot) && (plot.type === 'area' ? plot.grouping !== 'stacked' : plot.grouping === 'standard'));

function rowsOf(plots: readonly PlotView[]): { readonly plot: PlotView; readonly gap: number }[] {
  return plots.flatMap((plot) => {
    const gap = Math.max(plot.plot.gapDepth ?? 150, 0) / 100;
    return isDeep(plot) ? plot.series.map((view: SeriesView) => ({ plot: { ...plot, series: [view] }, gap })) : [{ plot, gap }];
  });
}

// Of a row, as part of the length of the categories: bars that stand in one row are as deep as they are wide, and otherwise
// each has a square.
function rowDepth([row]: ReturnType<typeof rowsOf>, count: number): number {
  const { plot, gap } = row!, { type, gapWidth, overlap } = plot.plot, band = 1 / Math.max(count, 1);
  return type !== 'bar' || isDeep(plot) ? band : (slots(plot.series.length, band, { gapWidth, overlap })[0]?.width ?? band) * (1 + gap);
}

// How high a turned box is, as part of the height of a flat chart (projection.ts).
function heightOf(rows: ReturnType<typeof rowsOf>, plots: readonly PlotView[], count: number): number {
  const places = count - (isBetween(plots) ? 0 : 1);
  return isDeep(rows[0]!.plot) ? shareOfHeight(places, rows.length, count) : count > 0 ? Math.max(places, 1) / count : 1;
}

// ---- layout ----

export function layoutCube(plots: readonly PlotView[], { free }: Arrangement, kit: Kit): Cube | undefined {
  const usable = plots.filter(({ categoryAxis, valueAxis }) => categoryAxis && valueAxis);
  if (!usable.length) return undefined;
  const { layout } = kit.chart.plotArea ?? {}, set = layout?.width !== undefined && layout.height !== undefined;
  const outer = set ? moved(free, layout, kit) : free, { x: across, y: down } = set ? { x: 0, y: 0 } : kit.rules.aroundCube(kit);
  let sides = { left: across, right: across, top: down, bottom: down }, seen = outer.height - 2 * down, cube = cubeIn(within(outer, sides), usable, kit, seen);
  if (set && layout.inner) return cube;
  for (let round = 0; round < 3; round++) { // the box is as large as its labels let it be
    const box = boxOf(cube.projection), around = cube.table ? union(box, cube.table.box) : box;
    const all = drawCubeAxes(cube, kit).reduce((bounds, { box: of }) => union(bounds, of), around);
    sides = {
      left: across + Math.max(0, box.x - all.x), top: down + Math.max(0, box.y - all.y),
      right: across + Math.max(0, all.x + all.width - box.x - box.width), bottom: down + Math.max(0, all.y + all.height - box.y - box.height),
    };
    const names = cube.axes.find(({ along }) => along === 2)?.labels.room;
    if (names) sides.right = Math.max(sides.right, across + names + kit.auto.measures.besideCube); // PowerPoint keeps this free, although the box may be wider further up
    cube = cubeIn(within(outer, sides), usable, kit, seen);
  }
  return cube;
}

function boxOf({ at, size: [width, height, depth] }: Projection): Rect {
  const corners = [0, width].flatMap((x) => [0, height].flatMap((y) => [0, depth].map((z) => at([x, y, z]))));
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

// The table of values hangs below the front edge.
function tableBelow(projection: Projection, front: number, plots: readonly PlotView[], kit: Kit): PlacedTable | undefined {
  const { at, size: [across] } = projection, { y, height } = boxOf(projection), [a] = at([0, 0, front]), [b] = at([across, 0, front]);
  const plot: Rect = { x: Math.min(a, b), y: y + height, width: Math.abs(b - a), height: 0 };
  const table = kit.chart.dataTable && layoutTable(kit.chart.dataTable, plots.filter((one) => !one.plot.horizontal), plot.width, kit);
  return table && { table, plot, box: { x: plot.x - table.header, y: plot.y, width: table.header + plot.width, height: table.height } };
}

function cubeIn(area: Rect, plots: readonly PlotView[], kit: Kit, seen: number): Cube {
  const uses = axisUses(plots), [first] = plots as [PlotView, ...PlotView[]], view = kit.chart.view ?? USUAL_VIEW;
  const category = uses.find(({ x }) => x)!, lying = category.vertical;
  const rows = rowsOf(plots), surface = first.plot.type === 'surface', deep = surface ? Math.max(rows.length - 1, 1) : rows.length;
  const length = lying ? Math.min(area.height / area.width, 1) : 1, { count } = first.categories;
  const depth = Math.min(Math.max((rows.length * length * rowDepth(rows, count) * (view.depth ?? 100)) / 100, SHALLOWEST), DEEPEST);
  const projection = project(view, { area, seen, depth, ...(kit.rules.isCubeInShape && { height: lying ? 1 : heightOf(rows, plots, count) }) }, kit.rules.slant), { size: [width, height, back], eye, at } = projection;

  const edge = (from: Point3, to: Point3): number => { const [a, b] = [at(from), at(to)]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  const lengths = { x: edge([0, 0, 0], [width, 0, 0]), y: edge([0, 0, 0], [0, height, 0]) };
  const scales = new Map(uses.map((use) => { // the lines that a flat chart has beside its axis have to be on it here, as in PowerPoint's pictures
    const long = use.vertical ? lengths.y : lengths.x;
    return [use.axis.id, (surface && !use.x && surfaceScale(first, kit)) || kit.rules.scaleOf(use, long, axisFont(use.axis, kit), kit, long)];
  }));
  const spaces = new Map(plots.map((plot) => {
    const value = scales.get(plot.valueAxis!.id)!;
    return [plot.plot.id, spaceOf({ x: 0, y: 0, width, height }, lying, scales.get(plot.categoryAxis!.id)!, value, groundOf(plot.categoryAxis, value))];
  }));
  const space = (plot: PlotView): Space => spaces.get(plot.plot.id)!, main = space(first);

  const far = eye[2] <= 0 ? back : 0, wall = eye[0] >= 0 ? 0 : width, floor = lying ? 0 : main.value.at(main.ground) * height;
  const table = tableBelow(projection, back - far, plots, kit), { depthAxis } = first;
  const depthScale = depthAxis && isDeep(first) ? categoryScale(depthAxis, { count: rows.length, between: !surface, ...(depthAxis.tickEvery !== undefined && { every: depthAxis.tickEvery }) }) : undefined;
  const placeOf = (i: number): number => (depthScale ? depthScale.at(i) : surface ? i / deep : (i + 0.5) / deep) * back;

  const axes = uses.map((use): CubeAxis => {
    const { axis, vertical } = use, scale = scales.get(axis.id)!, other = uses.find((one) => one.vertical !== vertical);
    const line = crossing(axis, other && { ...other, scale: scales.get(other.axis.id)! }), low = other?.axis.reversed ? 1 : 0;
    const side = axis.labels === 'low' ? low : axis.labels === 'high' ? 1 - low : line, font = axisFont(axis, kit);
    const labels = table && use.x && !vertical ? NO_LABELS : labelsOf(use, scale, vertical ? lengths.y : lengths.x, font, kit);
    if (vertical) { // the edges of the box that nothing is behind of
      const x = side < 0.5 ? 0 : width, z = x === wall ? back - far : far;
      return { axis, scale, labels, along: 1, from: [x, 0, z], to: [x, height, z] };
    }
    const y = use.x && !['low', 'high'].includes(axis.labels ?? '') ? floor : side < 0.5 ? 0 : height, z = side < 0.5 || y < height ? back - far : far;
    return { axis, scale, labels, along: 0, from: [0, y, z], to: [width, y, z] };
  });
  if (depthAxis && depthScale) {
    const font = axisFont(depthAxis, kit), names = seriesNames({ series: rows.map(({ plot }) => plot.series[0]!) }), x = width - wall;
    const labels = depthAxis.hidden || depthAxis.labels === 'none' ? NO_LABELS
      : categoryLabels(depthAxis, depthScale, names, { vertical: true, length: depthForLabels(at([x, floor, 0]), at([x, floor, back]), names, font, kit), font }, kit);
    axes.push({ axis: depthAxis, scale: depthScale, labels, along: 2, from: [x, floor, 0], to: [x, floor, back] });
  }
  return {
    projection, far, wall, floor, axes, space, ...(depthScale && { depth: depthScale }), ...(table && { table }),
    rows: rows.map(({ plot, gap }, i): Row => {
      const middle = isDeep(plot) ? placeOf(i) : back / 2, half = surface ? 0 : back / (isDeep(plot) ? deep : 1) / (1 + gap) / 2;
      return { plot, from: middle - half, to: middle + half };
    }),
    lift: ([x, y], z) => at([x, height - y, z]),
  };
}

// The names of series stand beside an edge that may lie flat: how high it would be if they stood on top of each other.
function depthForLabels([x1, y1]: Point, [x2, y2]: Point, { data }: Categories, font: CharacterProps, { environment }: Kit): number {
  const widest = largest((data?.values ?? []).map((name) => textWidth(String(name), font, environment))) || 1;
  return Math.max(Math.abs(y1 - y2), (Math.abs(x1 - x2) * lineHeight(font, environment)) / widest);
}

function labelsOf(use: AxisUse, scale: Scale, length: number, font: CharacterProps, kit: Kit): AxisLabels {
  const { axis, vertical } = use;
  return axis.hidden || axis.labels === 'none' ? NO_LABELS : kit.rules.labelsOf(use, scale, { vertical, length, font }, kit);
}

// ---- walls ----

export function drawWalls({ projection: { at, size: [width, height, depth] }, far, wall, floor, axes }: Cube, kit: Kit): Item[] {
  const { chart, auto } = kit, isLying = axes.some(({ axis, along }) => along === 1 && axis.type !== 'value'), looks = { sideWall: combine(auto.walls, chart.sideWall), floor: combine(auto.floor, chart.floor) };
  const face = (corners: readonly Point3[], look: ShapeLook, element: 'floor' | 'sideWall' | 'backWall'): Item[] => draw(kit, polygon(corners.map(at)), look, { source: { element } });
  // Bars that lie stand on the wall at their side, which is their floor.
  const side = (as: 'floor' | 'sideWall'): Item[] => face([[wall, 0, 0], [wall, 0, depth], [wall, height, depth], [wall, height, 0]], looks[as], as);
  const low = (as: 'floor' | 'sideWall'): Item[] => face([[0, floor, 0], [width, floor, 0], [width, floor, depth], [0, floor, depth]], looks[as], as);
  const across = (path: readonly Point3[], look: ShapeLook): Item[] => path.slice(1).flatMap((to, i) => draw(kit, segment(...at(path[i]!), ...at(to)), look, { fill: false }));
  const lines = axes.flatMap(({ axis, scale, along }) => ([['minorGridlines', auto.minorGridlines, true], ['majorGridlines', auto.majorGridlines, false]] as const).flatMap(([element, look, minor]) => {
    const own = axis[element];
    if (!own) return [];
    const drawn = places(scale, axis, minor).filter(isWithin).flatMap((part) => {
      if (along === 1) return across([[wall, part * height, depth - far], [wall, part * height, far], [width - wall, part * height, far]], combine(look, own));
      if (along === 0) return across([[part * width, floor, depth - far], [part * width, floor, far], ...upTheWall((y): Point3 => [part * width, y, far], floor, height)], combine(look, own));
      return across([[width - wall, floor, part * depth], [wall, floor, part * depth], ...upTheWall((y): Point3 => [wall, y, part * depth], floor, height)], combine(look, own));
    });
    return drawn.length ? [together(drawn, { element, axis: axis.id })] : [];
  }));
  return [
    ...(isLying ? low('sideWall') : side('sideWall')),
    ...face([[0, 0, far], [width, 0, far], [width, height, far], [0, height, far]], combine(auto.walls, chart.backWall), 'backWall'),
    ...(isLying ? side('floor') : low('floor')),
    ...lines,
  ];
}

// From a floor that is not at the bottom, lines go to both ends of the wall.
const upTheWall = (at: (y: number) => Point3, floor: number, height: number): Point3[] => (floor > 0 ? [at(0), at(height)] : [at(height)]);
const isWithin = (part: number): boolean => part > -1e-6 && part < 1 + 1e-6;

// ---- axes ----

const FARTHEST_GAP = 60, TICKS = { major: 3, minor: 2 } as const, TITLE_GAP = 3, SHORTEST = 4;

export interface Placed {
  readonly items: readonly Item[];
  readonly box: Rect;
}

export function drawCubeAxes(cube: Cube, kit: Kit): Placed[] {
  const { projection: { at, size } } = cube, { besideCube } = kit.auto.measures, middle = at([size[0] / 2, size[1] / 2, size[2] / 2]);
  const taken: Rect[] = []; // by the labels of the axes before
  return cube.axes.flatMap(({ axis, scale, labels, along, from, to }) => {
    if (axis.hidden && !axis.title) return []; // which is shown without its axis, too
    const [a, b] = [at(from), at(to)], source: ChartElement = { element: 'axis', axis: axis.id }, look = combine(kit.auto.axis, axis);
    const place = (part: number): Point => at(from.map((value, i) => value + (to[i]! - value) * part) as unknown as Point3);
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < SHORTEST) return []; // seen from its end
    const out = outwards(a, b, middle, along);
    const items: Item[] = draw(kit, segment(...a, ...b), look, { fill: false });
    const ticks = (mark: TickMark, long: number, minor: boolean): void => {
      const [outside, inside] = tickReach(mark, long);
      if (!outside && !inside) return;
      for (const part of places(scale, axis, minor).filter(isWithin)) {
        const [x, y] = place(part);
        items.push(...draw(kit, segment(x + out[0] * outside, y + out[1] * outside, x - out[0] * inside, y - out[1] * inside), look, { fill: false }));
      }
    };
    ticks(axis.minorTicks ?? 'none', TICKS.minor, true);
    ticks(axis.majorTicks ?? 'cross', TICKS.major, false);

    // Where two axes meet, the names of the series give way.
    const clear = (label: Label, at: Point): Placed => {
      let gap = besideCube, found = beside(label, labels.angle, at, out, gap);
      while (along === 2 && gap < FARTHEST_GAP && taken.some((box) => intersects(box, found.box))) found = beside(label, labels.angle, at, out, gap += 2);
      return found;
    };
    const written = labels.placed.filter(({ at: part }) => isWithin(part)).map(({ at: part, label }) => clear(label, place(part)));
    for (const { offset, room, spans } of labels.groups?.levels ?? []) {
      for (const { from: start, to: end, label } of spans) written.push(beside(label, 0, place((start + end) / 2), out, besideCube + offset + (room - label.height) / 2));
    }
    taken.push(...written.map(({ box }) => box));
    // Titles go on the far side of the labels.
    const line: Rect = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
    const reach = written.reduce((bounds, { box }) => union(bounds, box), cube.table && along === 0 ? union(line, cube.table.box) : line);
    const upright = along === 1, half: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const titled = (title: ChartTitle | undefined, words: string, element: 'axisTitle' | 'axisUnits', near: Rect): Placed[] => {
      const found = title && titleBox(title, words, axisTitleFont(kit), titleRoom(title, upright, kit), upright ? -90 : 0, kit);
      if (!found) return [];
      const { width, height } = found.label, left = out[0] < 0, [x, y] = along === 0 ? [half[0] - width / 2, near.y + near.height + TITLE_GAP]
        : [left ? near.x - TITLE_GAP - width : near.x + near.width + TITLE_GAP, half[1] - height / 2];
      const { scene, box } = paintTitle(found, x, y, { element, axis: axis.id }, kit);
      return [{ items: scene, box }];
    };
    if (axis.hidden) return titled(axis.title, 'Axis Title', 'axisTitle', reach);
    const units = titled(axis.displayUnits?.label, axis.displayUnits ? unitName(axis.displayUnits.unit) : '', 'axisUnits', reach);
    const title = titled(axis.title, 'Axis Title', 'axisTitle', units.reduce((bounds, { box }) => union(bounds, box), reach));
    return [{ items: [together([...items, ...written.flatMap((label) => label.items)], source)], box: reach }, ...units, ...title];
  });
}

// At right angles to an edge, away from the box.
function outwards(a: Point, b: Point, [x, y]: Point, along: 0 | 1 | 2): Point {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  if (length < 1) return along === 1 ? [-1, 0] : [0, 1];
  const normal: Point = [-dy / length, dx / length], away = (a[0] - x) * normal[0] + (a[1] - y) * normal[1];
  return away < 0 ? [-normal[0], -normal[1]] : normal;
}

// A label next to a point, in a direction from it.
function beside(label: Label, angle: number, [x, y]: Point, [dx, dy]: Point, gap: number): Placed {
  const px = x + dx * gap, py = y + dy * gap, { width, height } = turnedSize(label, angle);
  if (!angle || Math.abs(dy) <= Math.abs(dx)) {
    const middle: Point = [px + (dx * width) / 2, py + (dy * height) / 2];
    return { items: paintTurned(label, angle, [0.5, 0.5], ...middle), box: { x: middle[0] - width / 2, y: middle[1] - height / 2, width, height } };
  }
  // Slanted labels hang by one end.
  const last = (angle < 0) === (dy > 0), near = Math.sign(dy) * (label.height / 2) * Math.abs(Math.cos((angle * Math.PI) / 180));
  return { items: paintTurned(label, angle, [last ? 1 : 0, 0.5], px, py + near), box: { x: last ? px - width : px, y: dy > 0 ? py : py - height, width, height } };
}
