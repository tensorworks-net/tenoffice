// The outlines of a shape. A geometry is a section with a row for each piece: straight lines, arcs, splines. Each goes on
// from where the last one ended. What comes out has its lengths in points and goes down from the top left of the shape.
import { ellipticalArc } from '../../core/drawing/geometry/arc.ts';
import type { PathCommand, PathData } from '../../core/paint/scene.ts';
import { placeOf } from '../formula/parse.ts';
import { isCurve, type Curve, type Point } from '../formula/value.ts';
import { boardOf } from './pages.ts';
import type { SheetView } from './sheets.ts';

export interface Outline {
  readonly section: string;                // 'Geometry1'
  readonly path: PathData;
  readonly filled: boolean;
  readonly lined: boolean;
}

const FAR = 200;                           // inches: how long lines without an end are drawn
const MOST_KNOTS = 5000;                   // of a spline
const PIECES = 4;                          // that a spline is drawn in between two knots

const isNear = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 1e-7;

class Pen {
  readonly path: PathCommand[] = [];
  readonly #height: number;
  readonly #size: number;
  at: Point = { x: 0, y: 0 };

  constructor(height: number, size: number) { this.#height = height; this.#size = size; }

  #to({ x, y }: Point): [number, number] { return [x * this.#size, (this.#height - y) * this.#size]; }
  move(to: Point): void { this.path.push(['M', ...this.#to(to)]); this.at = to; }
  get isClosed(): boolean { return this.path.at(-1)?.[0] === 'Z'; }
  #begin(): void { if (!this.path.length || this.isClosed) this.move(this.at); }
  line(to: Point): void {
    if (this.isClosed && isNear(to, this.at)) return; // once more to where it was closed
    this.#begin();
    this.path.push(['L', ...this.#to(to)]);
    this.at = to;
  }
  curve(first: Point, second: Point, to: Point): void {
    this.#begin();
    this.path.push(['C', ...this.#to(first), ...this.#to(second), ...this.#to(to)]);
    this.at = to;
  }
}

// An arc of a circle whose middle stands so far to the right of the straight line, looking along it.
function arcTo(pen: Pen, to: Point, bow: number): void {
  const { at } = pen, dx = to.x - at.x, dy = to.y - at.y, chord = Math.hypot(dx, dy);
  if (Math.abs(bow) < 1e-9 || chord < 1e-9) { pen.line(to); return; }
  ellipticalTo(pen, to, { x: (at.x + to.x) / 2 + dy / chord * bow, y: (at.y + to.y) / 2 - dx / chord * bow }, 0, 1);
}

// The arc through a third point of an ellipse with one axis at this angle, that is so much longer than the other.
function ellipticalTo(pen: Pen, to: Point, through: Point, angle: number, ratio: number): void {
  const { at } = pen, cos = Math.cos(angle), sin = Math.sin(angle), stretch = Number.isFinite(ratio) && Math.abs(ratio) > 1e-9 ? Math.abs(ratio) : 1;
  const round = ({ x, y }: Point): Point => ({ x: x * cos + y * sin, y: (y * cos - x * sin) * stretch }); // there it is a circle
  const back = (x: number, y: number): Point => { const flat = y / stretch; return { x: x * cos - flat * sin, y: x * sin + flat * cos }; };
  const a = round(at), b = round(through), c = round(to), twice = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  const size = Math.max(Math.hypot(c.x - a.x, c.y - a.y), Math.hypot(b.x - a.x, b.y - a.y));
  if (Math.abs(twice) < 1e-9 * size * size || size < 1e-9) { pen.line(to); return; }
  const aa = a.x ** 2 + a.y ** 2, bb = b.x ** 2 + b.y ** 2, cc = c.x ** 2 + c.y ** 2;
  const x = (aa * (b.y - c.y) + bb * (c.y - a.y) + cc * (a.y - b.y)) / twice, y = (aa * (c.x - b.x) + bb * (a.x - c.x) + cc * (b.x - a.x)) / twice, radius = Math.hypot(a.x - x, a.y - y);
  const turn = 2 * Math.PI, from = Math.atan2(a.y - y, a.x - x), ahead = (angleTo: number): number => ((angleTo - from) % turn + turn) % turn;
  const middle = ahead(Math.atan2(b.y - y, b.x - x)), end = ahead(Math.atan2(c.y - y, c.x - x)), sweep = middle <= end ? end : end - turn;
  const curves = ellipticalArc(x, y, radius, radius, from, sweep);
  for (const [index, [x1, y1, x2, y2, x3, y3]] of curves.entries()) pen.curve(back(x1, y1), back(x2, y2), index === curves.length - 1 ? to : back(x3, y3));
}

function ellipse(pen: Pen, { x, y }: Point, a: Point, b: Point): void {
  const start = pen.at, ux = a.x - x, uy = a.y - y, vx = b.x - x, vy = b.y - y, spot = (p: number, q: number): Point => ({ x: x + p * ux + q * vx, y: y + p * uy + q * vy });
  pen.move(spot(1, 0));
  for (const [x1, y1, x2, y2, x3, y3] of ellipticalArc(0, 0, 1, 1, 0, 2 * Math.PI)) pen.curve(spot(x1, y1), spot(x2, y2), spot(x3, y3));
  pen.path.push(['Z']);
  pen.at = start;
}

// ---- splines ----

interface Spline { readonly degree: number; readonly points: readonly Point[]; readonly weights: readonly number[]; readonly knots: readonly number[] }

// By de Boor. The weights are carried along as a third coordinate.
function pointOn({ degree, points, weights, knots }: Spline, span: number, t: number): Point {
  const near = Array.from({ length: degree + 1 }, (_, i) => {
    const at = Math.max(0, Math.min(points.length - 1, span - degree + i)), weight = weights[at] ?? 1, { x, y } = points[at]!;
    return [x * weight, y * weight, weight] as [number, number, number];
  });
  for (let level = 1; level <= degree; level++) {
    for (let i = degree; i >= level; i--) {
      const low = knots[span - degree + i] ?? 0, high = knots[span + 1 + i - level] ?? 1, part = high > low ? (t - low) / (high - low) : 0, one = near[i]!, other = near[i - 1]!;
      near[i] = [other[0] + (one[0] - other[0]) * part, other[1] + (one[1] - other[1]) * part, other[2] + (one[2] - other[2]) * part];
    }
  }
  const [x, y, weight] = near[degree]!;
  return weight ? { x: x / weight, y: y / weight } : { x, y };
}

// Drawn as Bézier curves that go the same way at a few places of each piece.
function spline(pen: Pen, curve: Spline): void {
  const { degree, points, knots } = curve;
  if (points.length < 2 || degree < 1) return;
  if (degree === 1) { for (const point of points.slice(1)) pen.line(point); return; }
  const { length } = pen.path;
  for (let span = degree; span < points.length; span++) {
    const from = knots[span] ?? 0, to = knots[span + 1] ?? from;
    if (!(to > from)) continue;
    const step = (to - from) / PIECES, small = step * 1e-3, on = (t: number): Point => pointOn(curve, span, t);
    const slope = (t: number): Point => { const a = Math.max(from, t - small), b = Math.min(to, t + small), p = on(a), q = on(b); return { x: (q.x - p.x) / (b - a), y: (q.y - p.y) / (b - a) }; };
    let start = on(from), leaving = slope(from);
    for (let i = 1; i <= PIECES; i++) {
      const t = from + step * i, end = on(t), arriving = slope(t);
      pen.curve({ x: start.x + leaving.x * step / 3, y: start.y + leaving.y * step / 3 }, { x: end.x - arriving.x * step / 3, y: end.y - arriving.y * step / 3 }, end);
      start = end;
      leaving = arriving;
    }
  }
  if (pen.path.length === length) pen.line(points.at(-1)!); // knots that say nothing
}

function nurbs(pen: Pen, to: Point, row: { readonly lastKnot: number; readonly lastWeight: number; readonly firstKnot: number; readonly firstWeight: number }, { numbers }: Curve, width: number, height: number): void {
  const [endKnot = 1, degree = 3, xIn = 1, yIn = 1, ...rest] = numbers, points = [pen.at], weights = [row.firstWeight], knots = [row.firstKnot];
  for (let i = 0; i + 1 < rest.length && points.length < MOST_KNOTS; i += 4) {
    points.push({ x: rest[i]! * (xIn ? 1 : width), y: rest[i + 1]! * (yIn ? 1 : height) });
    knots.push(rest[i + 2] ?? 0);
    weights.push(rest[i + 3] ?? 1);
  }
  points.push(to);
  weights.push(row.lastWeight);
  knots.push(row.lastKnot);
  const order = Math.max(1, Math.min(points.length - 1, Math.trunc(degree)));
  while (knots.length < points.length + order + 1) knots.push(Math.max(endKnot, row.lastKnot));
  spline(pen, { degree: order, points, weights, knots });
}

// ---- rows ----

// `isSharp`: as they would be without round corners.
export function outlinesOf(view: SheetView, size: number, isSharp = false): Outline[] {
  const width = view.number('Width'), height = view.number('Height'), rounding = isSharp ? 0 : view.number('Rounding') * 72;
  return view.sections().filter((name) => /^Geometry\d+$/.test(name)).sort((a, b) => Number(a.slice(8)) - Number(b.slice(8))).flatMap((section): Outline[] => {
    const says = (cell: string): boolean => view.is(placeOf(cell, section));
    if (says('NoShow')) return [];
    const path = pathOf(view, section, width, height, size), rounded = rounding > 0 ? withRoundCorners(path, rounding, boardOf(view) !== undefined) : path;
    return path.length > 1 ? [{ section, path: rounded, filled: !says('NoFill'), lined: !says('NoLine') }] : [];
  });
}

function pathOf(view: SheetView, section: string, width: number, height: number, size: number): PathCommand[] {
  const pen = new Pen(height, size);
  let knotted: { degree: number; last: number; points: Point[]; knots: number[] } | undefined, start: Point = pen.at;
  const finish = (): void => {
    if (!knotted) return;
    const { degree, last, points, knots } = knotted;
    knotted = undefined;
    while (knots.length < points.length + degree + 1) knots.push(last);
    spline(pen, { degree: Math.max(1, Math.min(degree, points.length - 1)), points, weights: [], knots });
  };
  for (const row of view.rows(section)) {
    const type = view.rowType(section, row) ?? 'LineTo', at = (cell: string): number => view.number(placeOf(cell, section, row));
    const isRelative = type.startsWith('Rel'), spot = (x: string, y: string): Point => (isRelative ? { x: at(x) * width, y: at(y) * height } : { x: at(x), y: at(y) }), to = spot('X', 'Y');
    if (type !== 'SplineKnot') finish();
    switch (type) {
      case 'MoveTo': case 'RelMoveTo': pen.move(to); start = to; break;
      case 'LineTo': case 'RelLineTo': pen.line(to); break;
      case 'ArcTo': arcTo(pen, to, at('A')); break;
      case 'EllipticalArcTo': case 'RelEllipticalArcTo': ellipticalTo(pen, to, spot('A', 'B'), at('C'), at('D')); break;
      case 'RelCubBezTo': pen.curve(spot('A', 'B'), spot('C', 'D'), to); break;
      case 'RelQuadBezTo': {
        const { at: from } = pen, middle = spot('A', 'B'), toward = (end: Point): Point => ({ x: end.x + (middle.x - end.x) * 2 / 3, y: end.y + (middle.y - end.y) * 2 / 3 });
        pen.curve(toward(from), toward(to), to);
        break;
      }
      case 'Ellipse': ellipse(pen, to, spot('A', 'B'), spot('C', 'D')); break;
      case 'InfiniteLine': {
        const other = spot('A', 'B'), long = Math.hypot(other.x - to.x, other.y - to.y) || 1, dx = (other.x - to.x) / long * FAR, dy = (other.y - to.y) / long * FAR;
        pen.move({ x: to.x - dx, y: to.y - dy });
        pen.line({ x: to.x + dx, y: to.y + dy });
        break;
      }
      case 'SplineStart': knotted = { degree: Math.trunc(at('D')) || 3, last: at('C'), points: [pen.at, to], knots: [at('B'), at('A')] }; break;
      case 'SplineKnot': if (knotted && knotted.points.length < MOST_KNOTS) { knotted.points.push(to); knotted.knots.push(at('A')); } break;
      case 'NURBSTo': {
        const curve = view.value(placeOf('E', section, row));
        if (curve !== undefined && isCurve(curve)) nurbs(pen, to, { lastKnot: at('A'), lastWeight: at('B') || 1, firstKnot: at('C'), firstWeight: at('D') || 1 }, curve, width, height);
        else pen.line(to);
        break;
      }
      case 'PolylineTo': {
        const curve = view.value(placeOf('A', section, row)), [xIn = 1, yIn = 1, ...rest] = curve !== undefined && isCurve(curve) ? curve.numbers : [];
        for (let i = 0; i + 1 < rest.length; i += 2) pen.line({ x: rest[i]! * (xIn ? 1 : width), y: rest[i + 1]! * (yIn ? 1 : height) });
        pen.line(to);
        break;
      }
      default: pen.line(to);
    }
    // One that comes back to where it began is closed, so that its last corner looks like the others
    if (pen.path.length > 2 && !pen.isClosed && pen.path.at(-1)![0] !== 'M' && type !== 'SplineStart' && type !== 'SplineKnot' && isNear(pen.at, start)) pen.path.push(['Z']);
  }
  finish();
  return pen.path;
}

// ---- round corners ----

type Spot = readonly [number, number];
const ROUND = 0.5523;                      // of the way to a corner: where the points of a curve stand that is nearly a quarter of a circle

// On a board the corners of a shape take no more than a quarter of each side, and always as much, however pointed they are.
function withRoundCorners(path: readonly PathCommand[], radius: number, onBoard: boolean): PathData {
  const out: PathCommand[] = [];
  for (let from = 0; from < path.length;) {
    let to = from + 1;
    while (to < path.length && path[to]![0] !== 'M') to++;
    const part = path.slice(from, to), isStraight = part.length > 2 && part.every(([name]) => name === 'M' || name === 'L' || name === 'Z');
    if (isStraight) out.push(...rounded(part, radius, onBoard)); else out.push(...part);
    from = to;
  }
  return out;
}

function rounded(part: readonly PathCommand[], radius: number, onBoard: boolean): PathCommand[] {
  const isClosed = part.at(-1)![0] === 'Z', spots = part.filter(([name]) => name !== 'Z').map(([, x, y]) => [x, y] as Spot);
  if (isClosed && spots.length > 1 && Math.hypot(spots[0]![0] - spots.at(-1)![0], spots[0]![1] - spots.at(-1)![1]) < 1e-4) spots.pop();
  const count = spots.length, out: PathCommand[] = [];
  if (count < 3) return [...part];
  const corner = (index: number): void => {
    const before = spots[(index + count - 1) % count]!, at = spots[index]!, after = spots[(index + 1) % count]!;
    const a = Math.hypot(before[0] - at[0], before[1] - at[1]), b = Math.hypot(after[0] - at[0], after[1] - at[1]);
    const angle = Math.acos(Math.max(-1, Math.min(1, ((before[0] - at[0]) * (after[0] - at[0]) + (before[1] - at[1]) * (after[1] - at[1])) / (a * b || 1))));
    const share = onBoard && isClosed ? 4 : 2, cut = Math.min(onBoard ? radius : radius / Math.max(Math.tan(angle / 2), 1e-3), a / share, b / share), toward = (end: Spot, long: number, by: number): Spot => [at[0] + (end[0] - at[0]) / (long || 1) * by, at[1] + (end[1] - at[1]) / (long || 1) * by];
    const start = toward(before, a, cut), stop = toward(after, b, cut);
    out.push([out.length ? 'L' : 'M', ...start], ['C', ...toward(before, a, cut * (1 - ROUND)), ...toward(after, b, cut * (1 - ROUND)), ...stop]);
  };
  if (isClosed) { for (let i = 0; i < count; i++) corner(i); out.push(['Z']); return out; }
  out.push(['M', ...spots[0]!]);
  for (let i = 1; i < count - 1; i++) corner(i);
  out.push(['L', ...spots.at(-1)!]);
  return out;
}
