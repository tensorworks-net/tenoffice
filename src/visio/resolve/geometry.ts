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
  readonly fillBreaks?: ReadonlySet<PathCommand>;
}

const FAR = 200;                           // inches: how long lines without an end are drawn
const MOST_KNOTS = 5000, MAX_DEGREE = 25;  // MS-VSDX 2.4.2, SplineStart.D
const PIECES = 4;                          // that a spline is drawn in between two knots

const isNear = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 1e-7;

class Pen {
  readonly path: PathCommand[] = [];
  fillBreaks?: Set<PathCommand>;
  readonly #height: number;
  readonly #size: number;
  at: Point = { x: 0, y: 0 };
  #start = this.at;

  readonly local: boolean;
  constructor(height: number, size: number, local = false) { this.#height = height; this.#size = size; this.local = local; }

  #to({ x, y }: Point): [number, number] { return this.local ? [x, y] : [x * this.#size, (this.#height - y) * this.#size]; }
  move(to: Point): void { this.path.push(['M', ...this.#to(to)]); this.#start = this.at = to; }
  // A single cubic can enclose an area too. A spline is one run of rows and
  // only acquires its final point when the run is flushed.
  closeIfBack(): void {
    const end = this.path.at(-1)?.[0];
    if ((end === 'C' || end === 'L' && this.path.at(-2)?.[0] !== 'M') && isNear(this.at, this.#start)) this.path.push(['Z']);
  }
  get isClosed(): boolean { return this.path.at(-1)?.[0] === 'Z'; }
  #begin(): void { if (!this.path.length || this.isClosed) this.move(this.at); }
  line(to: Point): void {
    if (this.isClosed && isNear(to, this.at)) return; // once more to where it was closed
    this.#begin();
    this.path.push(this.local ? ['L', to.x, to.y] : ['L', to.x * this.#size, (this.#height - to.y) * this.#size]);
    this.at = to;
  }
  curve(first: Point, second: Point, to: Point): void {
    this.#begin();
    this.path.push(['C', ...this.#to(first), ...this.#to(second), ...this.#to(to)]);
    this.at = to;
  }
}

// ShapeSheet measures distances along the curve. Divide its sweep further in that case,
// for a cubic that looks like a quarter circle is a little longer than the quarter circle.
function circular(pen: Pen, x: number, y: number, radius: number, from: number, sweep: number) {
  if (!pen.local) return ellipticalArc(x, y, radius, radius, from, sweep);
  const count = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 8))), step = sweep / count;
  return Array.from({ length: count }, (_, i) => ellipticalArc(x, y, radius, radius, from + i * step, step)).flat();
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
  const curves = circular(pen, x, y, radius, from, sweep);
  for (const [index, [x1, y1, x2, y2, x3, y3]] of curves.entries()) pen.curve(back(x1, y1), back(x2, y2), index === curves.length - 1 ? to : back(x3, y3));
}

function ellipse(pen: Pen, { x, y }: Point, a: Point, b: Point): void {
  const start = pen.at, ux = a.x - x, uy = a.y - y, vx = b.x - x, vy = b.y - y, spot = (p: number, q: number): Point => ({ x: x + p * ux + q * vx, y: y + p * uy + q * vy });
  pen.move(spot(1, 0));
  if (pen.path.length > 1 && !pen.local) (pen.fillBreaks ??= new Set()).add(pen.path.at(-1)!);
  for (const [x1, y1, x2, y2, x3, y3] of circular(pen, 0, 0, 1, 0, 2 * Math.PI)) pen.curve(spot(x1, y1), spot(x2, y2), spot(x3, y3));
  pen.path.push(['Z']);
  pen.at = start;
}

// ---- splines ----

interface Spline { readonly degree: number; readonly points: readonly Point[]; readonly weights: readonly number[]; readonly knots: readonly number[] }

interface Sample { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number }

// De Boor in homogeneous coordinates. The last two points also give the exact derivative with respect to
// the fraction along this knot span. Adjacent knots may differ by as little as one floating-point step.
function pointOn({ degree, points, weights, knots }: Spline, span: number, fraction: number, near: Float64Array): Sample {
  const from = knots[span]!, to = knots[span + 1]!;
  for (let i = 0; i <= degree; i++) {
    const at = span - degree + i, weight = weights[at] ?? 1, { x, y } = points[at]!;
    near[3 * i] = x * weight;
    near[3 * i + 1] = y * weight;
    near[3 * i + 2] = weight;
  }
  for (let level = 1; level < degree; level++) {
    for (let i = degree; i >= level; i--) {
      const low = knots[span - degree + i]!, high = knots[span + 1 + i - level]!;
      const part = high > low ? (from - low + fraction * (to - from)) / (high - low) : 0;
      for (let j = 3 * i; j < 3 * i + 3; j++) near[j] = near[j - 3]! + (near[j]! - near[j - 3]!) * part;
    }
  }
  const i = 3 * (degree - 1), dx = near[i + 3]! - near[i]!, dy = near[i + 4]! - near[i + 1]!, dw = near[i + 5]! - near[i + 2]!;
  const weight = near[i + 2]! + fraction * dw, x = near[i]! + fraction * dx, y = near[i + 1]! + fraction * dy;
  if (!weight) return { x, y, dx: 0, dy: 0 };
  const px = x / weight, py = y / weight;
  return { x: px, y: py, dx: (dx - px * dw) * degree / weight, dy: (dy - py * dw) * degree / weight };
}

function spline(pen: Pen, curve: Spline): void {
  const { degree, points, knots, weights } = curve;
  if (points.length < 2 || degree < 1) return;
  if (degree === 1) { for (const point of points.slice(1)) pen.line(point); return; }
  // A non-rational quadratic or cubic span is one exact Bézier. Subdivide higher degrees and rational curves.
  const pieces = degree <= 3 && weights.every((w) => w === weights[0]) ? 1 : PIECES;
  const { length } = pen.path, near = new Float64Array(3 * (degree + 1)), step = 1 / (3 * pieces);
  for (let span = degree; span < points.length; span++) {
    if (!(knots[span + 1]! > knots[span]!)) continue;
    let start = pointOn(curve, span, 0, near);
    for (let i = 1; i <= pieces; i++) {
      const end = pointOn(curve, span, i / pieces, near);
      pen.curve({ x: start.x + start.dx * step, y: start.y + start.dy * step }, { x: end.x - end.dx * step, y: end.y - end.dy * step }, end);
      start = end;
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
  const order = Math.max(1, Math.min(MAX_DEGREE, points.length - 1, Math.trunc(degree)));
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
    const { path, fillBreaks } = pathOf(view, section, width, height, size), rounded = rounding > 0 ? withRoundCorners(path, rounding, boardOf(view) !== undefined) : path;
    return path.length > 1 ? [{ section, path: rounded, filled: !says('NoFill'), lined: !says('NoLine'), ...(fillBreaks && { fillBreaks }) }] : [];
  });
}

// Lifting the pen interrupts the stroke, but the fill continues in a straight
// line to the next part. An Ellipse starts a fresh area. A following part
// joins to its start point just as it would after any other closed loop.
export function filledPath({ path, fillBreaks, filled }: Outline): PathData {
  if (!filled || path.length < 2 || path.length === 2 && path[1]![0] === 'L') return [];
  let first = 1;
  while (first < path.length && path[first]![0] !== 'M') first++;
  if (first === path.length) return path.at(-1)![0] === 'Z' ? path : [...path, ['Z']];
  const out: PathCommand[] = [];
  for (let from = 0, to = first; from < path.length; from = to) {
    if (from) {
      to = from + 1;
      while (to < path.length && path[to]![0] !== 'M') to++;
    }
    const move = path[from]!;
    if (move[0] !== 'M' || to === from + 1) continue;
    if (!out.length) out.push(move);
    else if (fillBreaks?.has(move)) out.push(['Z'], move);
    else out.push(['L', move[1], move[2]]);
    for (let i = from + 1; i < to; i++) {
      const command = path[i]!;
      if (command[0] !== 'Z') out.push(command);
      else {
        // Rounding can leave the last edge implicit in the close command.
        const last = path[i - 1]!;
        if (last.at(-2) !== move[1] || last.at(-1) !== move[2]) out.push(['L', move[1], move[2]]);
      }
    }
  }
  if (out.length) out.push(['Z']);
  return out;
}

// Separate sections make one even-odd fill. Keep the same command array for
// a single closed outline, including very large polylines.
export function filledArea(outlines: readonly Outline[]): PathData {
  return outlines.length === 1 ? filledPath(outlines[0]!) : outlines.flatMap(filledPath);
}

// MS-VSDX 2.4.4.56. A picture names one local geometry with a string.
// Its visibility and NoFill only control the shape's own ink. A missing
// outline falls back to the frame, but a line crops away the whole picture.
export function pictureClip(view: SheetView, size: number, outlines?: readonly Outline[]): PathData | undefined {
  const value = view.value('ClippingPath');
  const name = typeof value === 'string' && /^Geometry(\d+)\.Path$/i.exec(value);
  if (!name || !Number(name[1])) return undefined;
  const section = 'Geometry' + Number(name[1]);
  const known = outlines?.find((part) => part.section === section);
  if (known) return filledPath({ ...known, filled: true });
  const { path, fillBreaks } = pathOf(view, section, view.number('Width'), view.number('Height'), size);
  if (path.length < 2) return undefined;
  const radius = view.number('Rounding') * 72;
  return filledPath({ section, path: radius > 0 ? withRoundCorners(path, radius, false) : path, filled: true, lined: false, fillBreaks });
}

// A path reference in a formula uses local inches, y up, even on a hidden geometry.
// Keep the boundaries between logical segments. Several cubics can make up one arc.
export function localPath(view: SheetView, section: string): { path: PathData; ends: number[] } {
  const ends: number[] = [];
  return { path: pathOf(view, section, view.number('Width'), view.number('Height'), 1, ends).path, ends };
}

function pathOf(view: SheetView, section: string, width: number, height: number, size: number, ends?: number[]): Pen {
  const pen = new Pen(height, size, !!ends);
  let knotted: { degree: number; last: number; points: Point[]; knots: number[] } | undefined;
  const finish = (): void => {
    if (!knotted) return;
    const { degree, last, points, knots } = knotted;
    knotted = undefined;
    const order = Math.max(1, Math.min(MAX_DEGREE, degree, points.length - 1));
    while (knots.length < points.length + order + 1) knots.push(last);
    spline(pen, { degree: order, points, weights: [], knots });
    pen.closeIfBack();
    ends?.push(pen.path.length);
  };
  for (const row of view.rows(section)) {
    const type = view.rowType(section, row) ?? 'LineTo', at = (cell: string): number => view.number(placeOf(cell, section, row));
    const isRelative = type.startsWith('Rel'), spot = (x: string, y: string): Point => (isRelative ? { x: at(x) * width, y: at(y) * height } : { x: at(x), y: at(y) }), to = spot('X', 'Y');
    if (type !== 'SplineKnot') finish();
    switch (type) {
      case 'MoveTo': case 'RelMoveTo': pen.move(to); break;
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
        const curve = view.value(placeOf('A', section, row)), values = curve !== undefined && isCurve(curve) ? curve.numbers : [];
        const x = values[0] ? 1 : width, y = values[1] ? 1 : height;
        for (let i = 2; i + 1 < values.length; i += 2) pen.line({ x: values[i]! * x, y: values[i + 1]! * y });
        pen.line(to);
        break;
      }
      default: pen.line(to);
    }
    if (!knotted) {
      pen.closeIfBack();
      if (ends && type !== 'MoveTo' && type !== 'RelMoveTo' && type !== 'SplineKnot') ends.push(pen.path.length);
    }
  }
  finish();
  return pen;
}

// ---- round corners ----

type Vertex = Extract<PathCommand, readonly ['M' | 'L', number, number]>;
const ROUND = 0.5523;                      // of the way to a corner: where the points of a curve stand that is nearly a quarter of a circle

function withRoundCorners(path: readonly PathCommand[], radius: number, onBoard: boolean): PathData {
  if (!onBoard) return roundGeometry(path, radius);
  const out: PathCommand[] = [];
  for (let from = 0; from < path.length;) {
    let to = from + 1;
    while (to < path.length && path[to]![0] !== 'M') to++;
    const part = from === 0 && to === path.length ? path : path.slice(from, to);
    const roundedPart = part.length > 2 && part.every(([name]) => name === 'M' || name === 'L' || name === 'Z') ? roundBoard(part, radius) : part;
    if (part === path) return roundedPart;
    for (const command of roundedPart) out.push(command);
    from = to;
  }
  return out;
}

// On a board the corners of a shape take no more than a quarter of each side, and always as much, however pointed they are.
function roundBoard(part: PathData, radius: number): PathData {
  const isClosed = part.at(-1)![0] === 'Z', spots = part as readonly Vertex[];
  let count = spots.length - (isClosed ? 1 : 0);
  if (isClosed && count > 1 && Math.hypot(spots[0]![1] - spots[count - 1]![1], spots[0]![2] - spots[count - 1]![2]) < 1e-4) count--;
  if (count < 3) return part;
  const out: PathCommand[] = [], share = isClosed ? 4 : 2;
  const corner = (index: number): void => {
    const before = spots[(index + count - 1) % count]!, at = spots[index]!, after = spots[(index + 1) % count]!;
    const x = at[1], y = at[2], ax = before[1] - x, ay = before[2] - y, bx = after[1] - x, by = after[2] - y;
    const a = Math.hypot(ax, ay), b = Math.hypot(bx, by), cut = Math.min(radius, a / share, b / share);
    const start = cut / (a || 1), stop = cut / (b || 1), first = start * (1 - ROUND), last = stop * (1 - ROUND);
    out.push([out.length ? 'L' : 'M', x + ax * start, y + ay * start],
      ['C', x + ax * first, y + ay * first, x + bx * last, y + by * last, x + bx * stop, y + by * stop]);
  };
  if (isClosed) { for (let i = 0; i < count; i++) corner(i); out.push(['Z']); return out; }
  out.push(spots[0]!);
  for (let i = 1; i < count - 1; i++) corner(i);
  out.push(spots[count - 1]!);
  return out;
}

// Rounding is a radius. Walk the section in pen order: a turn can use
// whatever is left of the incoming line and half of the next. The very
// first line initially offers half, reserving the rest for the last turn.
function roundGeometry(path: PathData, radius: number): PathData {
  if (path.length < 3) return path;
  const out: PathCommand[] = [path[0]!];
  let used = 0, first = 0, parts = 1;
  for (let i = 1; i < path.length; i++) {
    const at = path[i]!;
    if (at[0] === 'M') parts++;
    const before = path[i - 1]!, last = i === path.length - 2 && parts === 1 && path[i + 1]?.[0] === 'Z';
    const after = last ? path[1] : path[i + 1];
    if (at[0] !== 'L' || after?.[0] !== 'L' || before[0] === 'Z') {
      out.push(at);
      used = 0;
      continue;
    }
    const x = at[1], y = at[2], bx = after[1] - x, by = after[2] - y;
    const ax = (before[0] === 'C' ? before[5] : before[0] === 'Q' ? before[3] : before[1]) - x;
    const ay = (before[0] === 'C' ? before[6] : before[0] === 'Q' ? before[4] : before[2]) - y;
    const a = Math.sqrt(ax * ax + ay * ay), b = Math.sqrt(bx * bx + by * by);
    const cross = Math.abs(ax * by - ay * bx);
    // A repeated point, straight continuation or reversal has no arc.
    if (!(cross > a * b * 1e-12)) {
      out.push(at);
      used = 0;
      continue;
    }
    // tan(turn/2) is the length taken along each side per unit radius.
    // Choose the identity that avoids subtracting nearly equal numbers.
    const dot = ax * bx + ay * by;
    const tangent = dot > 0 ? (a * b + dot) / cross : cross / (a * b - dot);
    const cut = Math.min(radius * tangent, i === 1 ? a / 2 : a - used, last ? b - first : b / 2);
    if (i === 1) first = cut;
    used = cut;
    const ux = ax / a, uy = ay / a, vx = bx / b, vy = by / b;
    const endX = x + vx * cut, endY = y + vy * cut;
    out.push(['L', x + ux * cut, y + uy * cut]);
    if (last) out[0] = ['M', endX, endY];
    // For a circular arc a cubic's handles have length 4r/3 tan(turn/4).
    // Split turns over 90 degrees at the midpoint of the arc.
    const cosine = 1 / Math.sqrt(1 + tangent * tangent);
    if (tangent <= 1 + 1e-12) {
      const left = cut * (1 - 4 / 3 * cosine / (1 + cosine));
      out.push(['C', x + ux * left, y + uy * left, x + vx * left, y + vy * left, endX, endY]);
    } else {
      const length = (4 / 3) * (cut / tangent) * Math.sqrt((1 - cosine) / 2) / (1 + Math.sqrt((1 + cosine) / 2));
      const left = cut - length, along = cut / (2 * (1 + cosine));
      const mx = x + (ux + vx) * along, my = y + (uy + vy) * along;
      const dx = (vx - ux) * length / (2 * cosine), dy = (vy - uy) * length / (2 * cosine);
      out.push(['C', x + ux * left, y + uy * left, mx - dx, my - dy, mx, my],
        ['C', mx + dx, my + dy, x + vx * left, y + vy * left, endX, endY]);
    }
  }
  return out;
}
