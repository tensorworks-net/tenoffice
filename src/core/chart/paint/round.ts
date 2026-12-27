// Pies, doughnuts, and pies with a second plot beside them.
import type { Point } from '../../drawing/geometry/path.ts';
import type { Item, PathCommand, PathData, Rect } from '../../paint/scene.ts';
import { rectPath } from '../../paint/scene.ts';
import type { LabelPosition } from '../model.ts';
import { secondPoints } from '../split.ts';
import type { PlotView, PointView, SeriesView } from './data.ts';
import { INSETS, labelsOf, leaderLine, paintLabel, pointLabel, type PointLabel } from './labels.ts';
import { boundsOf } from './lines.ts';
import { combine, draw, segment, together, type Kit } from './look.ts';
import { drawPie3 } from './pie3.ts';
import { fillLook } from './series-look.ts';

export interface Slice {
  readonly view: SeriesView;
  readonly point: PointView;
  readonly center: Point;
  readonly inner: number;
  readonly outer: number;
  readonly from: number;                   // degrees clockwise from the top
  readonly to: number;
  readonly share: number;
  readonly squash?: number;                // of a pie that is seen at an angle: its height, of its width
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;
export const onCircle = ([x, y]: Point, radius: number, degrees: number): Point => [x + radius * Math.sin(radians(degrees)), y - radius * Math.cos(radians(degrees))];

const onSlice = ({ center, squash = 1 }: Slice, radius: number, degrees: number): Point => {
  const [x, y] = onCircle(center, radius, degrees);
  return [x, center[1] + (y - center[1]) * squash];
};

// An arc from one angle to another, as curves that go on from the current point.
export function arc(center: Point, radius: number, from: number, to: number): PathCommand[] {
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / 90)), step = (to - from) / count, handle = (4 / 3) * Math.tan(radians(step) / 4) * radius;
  return Array.from({ length: count }, (_, i): PathCommand => {
    const a = from + i * step, b = a + step, [x1, y1] = onCircle(center, radius, a), [x2, y2] = onCircle(center, radius, b);
    return ['C', x1 + handle * Math.cos(radians(a)), y1 + handle * Math.sin(radians(a)), x2 - handle * Math.cos(radians(b)), y2 - handle * Math.sin(radians(b)), x2, y2];
  });
}

export function ringPath(center: Point, inner: number, outer: number, from: number, to: number): PathData {
  const whole = Math.abs(to - from) > 359.99;
  if (inner <= 0) {
    return whole ? [['M', ...onCircle(center, outer, from)], ...arc(center, outer, from, to), ['Z']]
      : [['M', ...center], ['L', ...onCircle(center, outer, from)], ...arc(center, outer, from, to), ['Z']];
  }
  const back: PathCommand[] = [[whole ? 'M' : 'L', ...onCircle(center, inner, to)], ...arc(center, inner, to, from), ['Z']];
  return [['M', ...onCircle(center, outer, from)], ...arc(center, outer, from, to), ...(whole ? [['Z'] as const] : []), ...back];
}

export const totalOf = (points: readonly PointView[]): number => points.reduce((sum, { value }) => sum + Math.abs(value), 0);
export const explosionOf = ({ series }: SeriesView, { index }: PointView): number => Math.max(series.points?.[index]?.explosion ?? series.explosion ?? 0, 0) / 100;

export function slicesOf(view: SeriesView, points: readonly PointView[], start: number, center: Point, inner: number, outer: number, exploded: boolean, zeros = false): Slice[] {
  const total = totalOf(points), { counterclockwise } = view.plot.plot;
  let at = start;
  return points.map((point): Slice => {
    const share = total ? Math.abs(point.value) / total : 0, a = at, b = at += share * 360, [from, to] = counterclockwise ? [2 * start - b, 2 * start - a] : [a, b];
    const out = exploded ? explosionOf(view, point) * outer : 0;
    return { view, point, center: out ? onCircle(center, out, (from + to) / 2) : center, inner, outer, from, to, share };
  }).filter(({ share }) => share > 0 || zeros);
}

// The box around a slice, which is what its gradient spans: around its corners, and where it goes furthest out between them.
export function boxOf(slice: Slice): Rect {
  const { inner, outer, from, to } = slice, angles = [from, to];
  for (let angle = Math.ceil(from / 90) * 90; angle < to; angle += 90) angles.push(angle);
  return boundsOf(angles.flatMap((angle) => [onSlice(slice, inner, angle), onSlice(slice, outer, angle)]));
}

export const drawSlice = (slice: Slice, kit: Kit): Item[] => {
  const { view, point, center, inner, outer, from, to } = slice;
  // A zero has no area but its outline and label can still be seen. A gauge uses
  // the resulting radius as a needle over its colored ring.
  const path = slice.share ? ringPath(center, inner, outer, from, to) : segment(...onCircle(center, outer, from), ...onCircle(center, inner, from));
  return draw(kit, path, fillLook(view, point.index, kit), { fill: !!slice.share, box: boxOf(slice), source: { element: 'series', series: view.index, point: point.index } });
};

// A pie has room for one series. Overlaid pies and rings share the same square,
// even when only one of them has outside labels.
const shownIn = ({ plot, series }: PlotView) => plot.type === 'pie' ? series.slice(0, 1) : series;

export function drawRound(plots: readonly PlotView[], area: Rect, kit: Kit): Item[] {
  const flat = plots.filter(({ plot }) => plot.type !== 'ofPie' && !plot.threeD);
  const room = Math.min(area.width, area.height) / 2, middle: Point = [area.x + area.width / 2, area.y + area.height / 2];
  const radius = room - roomForLabels(flat.flatMap(shownIn), room, kit);
  const box = { x: middle[0] - radius, y: middle[1] - radius, width: radius * 2, height: radius * 2 };
  const background = flat.length && kit.chart.plotArea ? draw(kit, rectPath(box), kit.chart.plotArea, { box, source: { element: 'plotArea' } }) : [];
  return [...background, ...plots.flatMap((plot) => {
    if (plot.plot.type === 'ofPie') return drawOfPie(plot, area, kit);
    if (plot.plot.threeD) return drawPie3(plot, area, kit);
    const shown = shownIn(plot), outer = Math.max(radius / (1 + wayOut(shown)), room * 0.2);
    return drawRings(plot, shown, middle, outer, kit);
  })];
}

function drawRings({ plot }: PlotView, shown: readonly SeriesView[], middle: Point, outer: number, kit: Kit): Item[] {
  const { type, firstAngle = 0, holeSize = 50 } = plot;
  const hole = type === 'doughnut' ? (outer * Math.min(Math.max(holeSize, 1), 90)) / 100 : 0, ring = (outer - hole) / Math.max(shown.length, 1);
  const slices = shown.flatMap((view, i) => slicesOf(view, view.points, firstAngle, middle, hole + i * ring, hole + (i + 1) * ring, i === shown.length - 1, true));
  return [...slices.flatMap((slice) => drawSlice(slice, kit)), ...sliceLabels(slices, kit)];
}

// How far all slices are from the center, of the radius. Single ones that were taken out leave the others as large as they are.
export const wayOut = (shown: readonly SeriesView[]): number => Math.max(shown.at(-1)?.series.explosion ?? 0, 0) / 100;

// Labels that are outside, or may be, make the pie smaller; how large they are does not matter. One that was moved counts as
// the others of its series do. A set size is the pie's.
export function roomForLabels(shown: readonly SeriesView[], room: number, kit: Kit): number {
  if (kit.chart.plotArea?.layout?.width !== undefined) return 0;
  const outside = shown.some((view) => view.points.some((point) => {
    const look = pointLabel(view, point, kit, 1)?.look;
    return look && !INNER.has((look.layout ? labelsOf(view)?.position : look.position) ?? 'bestFit');
  }));
  return outside ? Math.min(room * LABEL_ROOM.part + LABEL_ROOM.more, room / 2) : 0;
}

const LABEL_ROOM = { part: 1 / 8, more: 1.376 }, INNER: ReadonlySet<LabelPosition> = new Set(['center', 'insideEnd', 'insideBase']);

// ---- labels ----

interface PlacedLabel {
  readonly slice: Slice;
  readonly found: PointLabel;
  readonly outside: boolean;
  readonly gap: Point;
  readonly angle: number;                  // where the middle of its slice is
  x: number;
  y: number;
  turned: number;                          // how far it went from there, in degrees
}

export function sliceLabels(slices: readonly Slice[], kit: Kit): Item[] {
  const placed: PlacedLabel[] = [];
  for (const slice of slices) {
    const found = pointLabel(slice.view, slice.point, kit, slice.share);
    if (!found) continue;
    const { view, point, share, outer, inner: hole, center } = slice, angle = (slice.from + slice.to) / 2, position = found.look.position ?? 'bestFit';
    const put = ({ label, look }: PointLabel, middle: number): void => {
      const [x, y] = onSlice(slice, middle, angle);
      placed.push({ slice, found: { label, look }, outside: false, gap: TOUCHING, angle, x: x - label.width / 2, y: y - label.height / 2, turned: 0 });
    };
    if (hole > 0) put(found, (hole + outer) / 2);
    else if (position === 'bestFit' || position === 'outsideEnd') {
      const best = position === 'bestFit', isMoved = found.look.layout !== undefined;
      const fitting = best && !isMoved ? fittingIn(slice, [() => found, () => pointLabel(view, point, kit, share, found.label.width * HALF)]) : undefined; // in one line, or else in two
      if (fitting) placed.push({ slice, found: fitting.found, outside: false, gap: TOUCHING, angle, x: center[0] + fitting.at[0] - fitting.found.label.width / 2, y: center[1] + fitting.at[1] - fitting.found.label.height / 2, turned: 0 });
      else {
        const gap = best ? TOUCHING : APART, [x, y] = beyond(slice, found.label, angle, gap);
        placed.push({ slice, found, outside: true, gap, angle, x, y, turned: 0 });
      }
    } else put(found, Math.max(position === 'center' ? outer / 2 : outer * (1 - RIM) - reachOf(found.label, angle), outer * 0.3));
  }
  spread(placed.filter(({ outside, found: { look } }) => outside && !look.layout && (look.position ?? 'bestFit') === 'bestFit'), kit);
  return placed.flatMap(({ slice, found, x, y, outside, angle }) => {
    const edge = onSlice(slice, slice.outer, angle), leader = labelsOf(slice.view)?.leaderLines;
    const usual = found.look.layout || !outside || leader === false ? [] : leaderLine({ x, y, width: found.label.width, height: found.label.height }, edge, leader ?? {}, kit);
    return [...usual, ...paintLabel(found, [x, y], slice, (box) => (isOver(slice, box) ? undefined : edge), kit)];
  });
}

const HALF = 0.56;                         // of the width of a label, to break its text into two lines
const RIM = 0.037;                         // of the radius, between the rim and a label inside
const APART: Point = [0.053, 0.04], TOUCHING: Point = [0, 0]; // and a label outside, across and down
const TURN = 3.04;                         // how fast labels go aside from the top and the bottom of a pie

// Where a label is that is beside the pie: next to it at the sides, above and below it elsewhere, and between these at the
// corner that is nearest.
function beyond(slice: Slice, { width, height }: PointLabel['label'], angle: number, [across, down]: Point): Point {
  const [x, y] = onSlice(slice, slice.outer, angle), [dx, dy] = onCircle([0, 0], 1, angle);
  const aside = Math.sign(dx) * Math.min(1, TURN * Math.abs(dx / dy)), over = Math.sign(dy) * Math.min(1, Math.abs(dy / dx));
  return [x + dx * across * slice.outer + ((aside - 1) * width) / 2, y + dy * down * slice.outer + ((over - 1) * height) / 2];
}

// Whether the middle of a label is on the pie.
const isOver = ({ center, outer, squash = 1 }: Slice, { x, y, width, height }: Rect): boolean =>
  Math.hypot(x + width / 2 - center[0], (y + height / 2 - center[1]) / squash) < outer;

// From the middle of a label to its edge in a direction.
const reachOf = ({ width, height }: { readonly width: number; readonly height: number }, angle: number): number => {
  const sin = Math.abs(Math.sin(radians(angle))), cos = Math.abs(Math.cos(radians(angle)));
  return Math.min(sin ? width / 2 / sin : Infinity, cos ? height / 2 / cos : Infinity);
};

// How far from the center a label may be whose corners all have to be on the pie. NaN if it is larger than that.
function farthestIn({ outer, squash = 1 }: Slice, { width, height }: PointLabel['label'], angle: number): number {
  const [dx, dy] = onCircle([0, 0], 1, angle), w = width / 2, h = height / 2 / squash, along = Math.abs(dx) * w + Math.abs(dy) * h;
  return Math.sqrt(along ** 2 + (outer - 1) ** 2 - w ** 2 - h ** 2) - along;
}

function fittingIn(slice: Slice, ways: readonly (() => PointLabel | undefined)[]): { readonly found: PointLabel; readonly at: Point } | undefined {
  for (const way of ways) {
    const found = way(), at = found && placeInside(slice, found.label);
    if (at) return { found, at };
  }
  return undefined;
}

const WIDE = 45, ASIDE = 1;                // degrees: half a slice in which a label may leave the middle, and by how much at a time

// The middle of a label inside of its slice, seen from the center: near the rim in the middle of the slice, or as near to that as
// its text is within the slice. In a wide one it is level with the middle of the rim.
function placeInside(slice: Slice, label: PointLabel['label']): Point | undefined {
  const { from, to, outer, squash = 1 } = slice, half = (to - from) / 2, angle = (from + to) / 2, [dx, dy] = onCircle([0, 0], 1, angle), rim = outer - 1;
  if (half >= WIDE && Math.abs(dx) > Math.abs(dy)) {
    const level = dy * rim, x = Math.sqrt(rim ** 2 - (Math.abs(level) + label.height / 2 / squash) ** 2) - label.width / 2, at: Point = [Math.sign(dx) * x, level * squash];
    if (x > 0 && isTextWithin(slice, label, at)) return at;
  }
  for (let off = 0; off < half; off += ASIDE) for (const turned of off ? [angle + off, angle - off] : [angle]) {
    const middle = farthestIn(slice, label, turned), [x, y] = onCircle([0, 0], middle, turned), at: Point = [x, y * squash];
    if (middle > 0 && isTextWithin(slice, label, at)) return at;
  }
  return undefined;
}

const isTextWithin = (slice: Slice, { width, height }: PointLabel['label'], at: Point): boolean => isWithin(slice, at, width / 2 - INSETS.insetLeft, height / 2 - INSETS.insetTop, 0.3);

// Whether the corners of a box are between the sides of a slice: that of half this width and height around a point as seen from
// the center. They may be `beyond` them by some degrees.
export function isWithin({ from, to, squash = 1 }: Slice, [x, y]: Point, w: number, h: number, beyond = 0): boolean {
  const half = (to - from) / 2, middle = (from + to) / 2;
  return half >= 90 || [[x - w, y - h], [x + w, y - h], [x - w, y + h], [x + w, y + h]].every(([cx, cy]) => Math.abs((((Math.atan2(cx!, -cy! / squash) * 180) / Math.PI - middle) % 360 + 540) % 360 - 180) <= half + beyond);
}

const STEP = 1, FARTHEST = 60, ROUNDS = 120;  // degrees
const CROWD = 200;                         // so many labels are on top of each other wherever they go

// Labels that may be where they fit best move along the rim until none lies on the next ones.
function spread(labels: readonly PlacedLabel[], kit: Kit): void {
  if (labels.length > CROWD) return;
  const turn = (one: PlacedLabel, by: number): void => {
    const { label } = one.found;
    one.turned = Math.min(Math.max(one.turned + by, -FARTHEST), FARTHEST);
    const [x, y] = beyond(one.slice, label, one.angle + one.turned, one.gap);
    one.x = Math.max(Math.min(x, kit.width - label.width), 0);
    one.y = Math.max(Math.min(y, kit.height - label.height), 0);
  };
  const pairs = labels.flatMap((one, i) => [1, 2].filter((next) => next < labels.length - (next === 1 ? 0 : 1)).map((next) => [one, labels[(i + next) % labels.length]!] as const));
  for (let round = 0; round < ROUNDS; round++) {
    const crowded = pairs.filter(([a, b]) => touch(a, b));
    if (!crowded.length) break;
    for (const [a, b] of crowded) { turn(a, -STEP); turn(b, STEP); }
  }
}

const touch = (a: PlacedLabel, b: PlacedLabel): boolean => {
  const { width, height } = a.found.label, other = b.found.label;
  return a.x < b.x + other.width && b.x < a.x + width && a.y < b.y + other.height * 0.9 && b.y < a.y + height * 0.9;
};

// ---- a pie with some of its slices taken apart ----

function drawOfPie(plot: PlotView, room: Rect, kit: Kit): Item[] {
  const [view] = plot.series;
  if (!view) return [];
  const outside = roomForLabels([view], Math.min(room.width, room.height) / 2, kit);
  const area: Rect = { x: room.x + outside, y: room.y + outside, width: room.width - 2 * outside, height: room.height - 2 * outside };
  const { gapWidth = 100, secondSize = 75, second: kind = 'pie', seriesLines } = plot.plot;
  const taken = secondPoints(plot.plot, view.points), gone = new Set(taken), first = view.points.filter((point) => !gone.has(point));
  // First pie, gap, second plot: their widths in radii of the first. A bar that would be too high is as high as there is room, beside a pie half as high.
  const isPie = kind === 'pie', gap = (gapWidth / 100) * (isPie ? 1 : 0.5), unitsOf = (scale: number): number => 2 + gap + (isPie ? 2 * scale : scale);
  const wanted = Math.min(Math.max(secondSize, 5), 200) / 100, isTooHigh = !isPie && wanted > 1 && (area.width / unitsOf(wanted)) * wanted > area.height / 2, scale = isTooHigh ? 2 : wanted;
  const units = unitsOf(scale), radius = Math.min(area.width / units, area.height / 2 / Math.max(scale, 1)), left = area.x + (area.width - units * radius) / 2, y = area.y + area.height / 2;
  const center: Point = [left + radius, y], small = radius * scale, x = left + radius * (2 + gap);

  const sum = totalOf(taken), other: PointView = { index: view.points.length, at: 0, value: sum, from: 0, to: sum, joined: false };
  const whole = totalOf(view.points), part = whole ? sum / whole : 0, half = part * 180; // what was taken out faces the second plot
  const slices = slicesOf(view, taken.length ? [...first, other] : first, 90 + half, center, 0, radius, true);
  const items = slices.flatMap((slice) => drawSlice(slice, kit));
  const labels = sliceLabels(slices.filter(({ point }) => point !== other || labelsOf(view)?.showValue), kit);
  if (!taken.length || !sum) return [...items, ...labels];

  const pieces = slicesOf(view, taken, isPie ? 90 + half : 0, [x + small, y], 0, small, true).map((slice) => ({ ...slice, share: slice.share * part }));
  const second: Drawn = isPie ? { items: pieces.flatMap((slice) => drawSlice(slice, kit)), labels: sliceLabels(pieces, kit) }
    : pile(pieces, { x, y: y - small, width: small, height: 2 * small }, kit);
  const up = onCircle(center, radius, 90 - half), down = onCircle(center, radius, 90 + half), ends = isPie ? x + small : x;
  const lines = [segment(...up, ends, y - small), segment(...down, ends, y + small)];
  const joined = seriesLines && together(lines.flatMap((path) => draw(kit, path, combine(kit.auto.lines, seriesLines), { fill: false })), { element: 'seriesLines', plot: plot.plot.id });
  return [...items, ...second.items, ...(joined ? [joined] : []), ...labels, ...second.labels];
}

interface Drawn {
  readonly items: readonly Item[];
  readonly labels: readonly Item[];
}

// The slices as pieces of a bar.
function pile(slices: readonly Slice[], { x, y, width, height }: Rect, kit: Kit): Drawn {
  let top = y;
  const drawn = slices.map(({ view, point, share, from, to }): Drawn => {
    const box = { x, y: top, width, height: ((to - from) / 360) * height }, found = pointLabel(view, point, kit, share);
    top += box.height;
    const items = draw(kit, rectPath(box), fillLook(view, point.index, kit), { box, source: { element: 'series', series: view.index, point: point.index } });
    if (!found) return { items, labels: [] };
    const beside = found.look.position === 'outsideEnd';
    const at: Point = [beside ? x + width + 2 : x + (width - found.label.width) / 2, box.y + (box.height - found.label.height) / 2];
    return { items, labels: paintLabel(found, at, { view, point }, () => [x + width, box.y + box.height / 2], kit) };
  });
  return { items: drawn.flatMap(({ items }) => items), labels: drawn.flatMap(({ labels }) => labels) };
}
