// How lines are drawn: their patterns, and the forty-five things that may stand at their ends.
import { distance, outlineBounds, pathOf, pointAt, segmentSteps, splitSegment, subpaths, type Point, type Segment, type Subpath } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { solid, type Item, type Matrix, type Paint, type PathCommand, type PathData, type Stroke } from '../../core/paint/scene.ts';

// ---- patterns ----

// Dashes and gaps by the width of the line. From 9 on they are the same once more, closer together, and from 16 on wider apart.
const D = 8, L = 20;
const PATTERNS: readonly (readonly number[])[] = [[D], [1], [D, 1], [D, 1, 1], [D, D, 1], [L, D], [L, D, D]];

export function dashOf(pattern: number, width: number, cap: Stroke['cap']): readonly number[] | undefined {
  if (!Number.isInteger(pattern) || pattern < 2 || pattern > 23) return undefined;
  const [dash, gap] = pattern === 23 ? [1, 1] : pattern < 9 ? [1, 4] : pattern < 16 ? [0.5, 2] : [2, 8];
  const row = pattern === 23 ? [1] : PATTERNS[(pattern - 2) % 7]!, ends = cap === 'butt' ? 0 : 1; // a round end is not to fill the gap
  return row.flatMap((length) => [Math.max(0.001, (length === 1 ? 1 : length * dash) - ends) * width, (gap + ends) * width]);
}

// Only a section made of one closed figure joins its ends. Its dash pattern
// begins on the closing edge, just before the first vertex. A curved edge
// starts with the last piece of the turn (about 1/64 of a circle).
export function closedStroke(path: PathData, stroke: Stroke, rounded: boolean): { path: PathData; stroke: Stroke } {
  if (path.at(-1)?.[0] !== 'Z' || path.some(([kind], i) => kind === 'M' && i > 0)) {
    return { path: subpaths(path).flatMap(({ segments }) => pathOf({ segments, closed: false })), stroke };
  }
  if (!stroke.dash) return { path, stroke };
  const piece = subpaths(path)[0];
  if (!piece) return { path, stroke };
  // Rounding turns the first vertex into the curve which completes the outline.
  const first = rounded && piece.segments[0]!.length > 2;
  const segments = first ? piece.segments.slice(1) : piece.segments.slice(0, -1), last = piece.segments.at(first ? 0 : -1)!;
  if (last.length === 2) segments.unshift(last);
  else {
    const [before, after] = splitSegment(last, 15 / 16);
    segments.unshift(after);
    segments.push(before);
  }
  const delay = stroke.cap === 'round' ? stroke.width : stroke.cap === 'square' ? stroke.width / 2 : 0;
  return { path: pathOf({ segments, closed: true }), stroke: delay ? { ...stroke, dashOffset: -delay } : stroke };
}

// ---- ends ----

// Each is drawn with its tip at 0,0 and the line going off to the right, where 1 is half of how high most of them are. In
// front of a path stands what is done with it: '*' it is filled, 'o' it is a line around white, '-' a line alone. A circle
// is 'O', the middle and the radius. `back` is where the line itself begins.
interface End { readonly parts: readonly string[]; readonly back: number }

const SHORT = 'M0 0L1 -1L1 1Z', TRIANGLE = 'M0 0L2 -1L2 1Z', LONG = 'M0 0L3 -1L3 1Z';
const NOTCHED = 'M0 0L2 -1C1.667 -0.37 1.667 0.37 2 1Z', FULL = 'M0 0L2 -1C2.333 -0.37 2.333 0.37 2 1Z';
const CURVED = 'M0.04 0C0.82 -0.01 1.53 -0.43 1.94 -1.1C1.55 -0.42 1.55 0.42 1.94 1.1C1.53 0.43 0.82 0.01 0.04 0Z';
const OPEN = '-M2 -1L0 0L2 1', DOUBLE = '-M4 -1L2 0L4 1', FOOT = '-M0 -0.75L1.5 0L0 0.75';
const ROUND = 'O0 0 0.75', SQUARE = 'M-0.75 -0.75L0.75 -0.75L0.75 0.75L-0.75 0.75Z', BALL = 'O0.75 0 0.75';
const bar = (x: number): string => `-M${x} -0.75L${x} 0.75`;
const end = (back: number, ...parts: string[]): End => ({ parts, back });
const relation = (circle: string): End[] => [
  end(1.5, circle, bar(2.25)), end(1.5, circle, bar(2.25), bar(3)), end(1.5, circle, bar(2.25), bar(3), bar(3.75)),
  end(6, circle, 'oM1.5 0L3.75 -1.15L6 0L3.75 1.15Z'),
];

const ENDS: readonly (End | undefined)[] = [
  undefined,
  end(0, '-M1 -1L0 0L1 1'), end(1, '*' + SHORT), end(0, OPEN), end(2, '*' + TRIANGLE), end(1.75, '*' + NOTCHED), end(2.25, '*' + FULL),
  end(0, '-M1.84 -0.96C1.44 -0.38 0.78 -0.03 0.08 0C0.78 0.03 1.44 0.38 1.84 0.96'), end(1.75, '*' + NOTCHED), end(0, '-M-1 1L1 -1'),
  end(0.75, '*' + ROUND), end(0.75, '*' + SQUARE), end(0, '-M3 -1L0 0L3 1'), end(3, '*' + LONG),
  end(3, 'o' + LONG), end(1, 'o' + SHORT), end(2, 'o' + TRIANGLE), end(1.75, 'o' + NOTCHED), end(2.25, 'o' + FULL), end(1.65, 'o' + CURVED),
  end(0.75, 'o' + ROUND), end(0.75, 'o' + SQUARE), end(4.5, 'oM0 0L2.25 -1.125L4.5 0L2.25 1.125Z'), end(0, '-M1.5 -1L2.5 1'),
  end(0, bar(1.5)), end(0, bar(1.5), bar(2.25)), end(0, bar(1.5), bar(2.25), bar(3)),
  end(0, FOOT), end(0, FOOT, bar(2)), end(3, FOOT, '-M0 0L1.5 0', 'oO2.25 0 0.75'), end(3, '-M0 0L1.5 0', bar(0.75), 'oO2.25 0 0.75'),
  ...relation('o' + BALL), ...relation('*' + BALL),
  end(4, '*' + TRIANGLE, '*M2 0L4 -1L4 1Z'), end(4, 'o' + TRIANGLE, 'oM2 0L4 -1L4 1Z'), end(1.5, 'o' + BALL), end(0.75, '*' + ROUND),
  end(0, OPEN, DOUBLE), end(0, OPEN, bar(3)), end(0, OPEN, DOUBLE, bar(5)),
];

// Built-in sizes add a fixed paper length to the weight of the pen.
// Custom masters scale by the weight instead.
const EXTRA = [1.44, 1.8, 2.52, 3.24, 3.96, 9, 18];
const halfHeight = (size: number, width: number): number => width + (EXTRA[size] ?? EXTRA[2]!);
const SIZES = [0.6, 0.8, 1, 1.3, 1.7, 2.6, 3.7];
export const endScale = (size: number): number => SIZES[size] ?? 1;

const QUARTER = 0.5523;
function read(text: string): PathCommand[] {
  return (text.match(/[A-Z][^A-Z]*/g) ?? []).flatMap((piece): PathCommand[] => {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = piece.slice(1).trim().split(/\s+/).map(Number);
    switch (piece[0]) {
      case 'M': return [['M', a, b]];
      case 'L': return [['L', a, b]];
      case 'C': return [['C', a, b, c, d, e, f]];
      case 'O': {
        const spot = (x: number, y: number): [number, number] => [a + x * c, b + y * c], arcs = [[1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0]] as const;
        return [['M', ...spot(1, 0)], ...arcs.map(([x, y, p, q]): PathCommand => ['C', ...spot(x + p * QUARTER, y + q * QUARTER), ...spot(p + x * QUARTER, q + y * QUARTER), ...spot(p, q)]), ['Z']];
      }
      default: return [['Z']];
    }
  });
}

const WHITE: Paint = solid([255, 255, 255, 1]);

// There are only as many templates as there are parts of built-in arrows.
const templates = new Map<string, PathData>();
function templateFor(part: string): PathData {
  let template = templates.get(part);
  if (!template) templates.set(part, template = read(part.slice(1)));
  return template;
}

// Refine a bracket along a Bézier segment. Linear interpolation normally
// converges in two or three steps. Bisect if a repeated control point or
// a nearly tangent crossing makes one side of the bracket stand still.
function crossing(segment: Segment, tip: Point, last: boolean, cut: number, low: number, high: number, near: number, far: number): number {
  if (far === cut) return high;
  for (let k = 0; k < 36; k++) {
    const fraction = (cut - near) / (far - near);
    const t = low + (high - low) * (k > 2 && (fraction < 0.2 || fraction > 0.8) ? 0.5 : fraction);
    const away = distance(tip, pointAt(segment, last ? 1 - t : t));
    if (Math.abs(away - cut) < 1e-6) return t;
    if (away < cut) { low = t; near = away; }
    else { high = t; far = away; }
  }
  return (low + high) / 2;
}

function bendsAt(tip: Point, a: Point, b: Point, length: number): boolean {
  const x = a[0] - tip[0], y = a[1] - tip[1], u = b[0] - a[0], v = b[1] - a[1];
  return x * u + y * v < 0 || Math.abs(x * v - y * u) > 1e-6 * length;
}

// A setback is the straight distance from the tip to the cut, including
// on an arc. Bracket the first crossing, then refine just that piece so
// the exposed curve keeps its original control points.
function nearEnd({ segments, closed }: Subpath, last: boolean, cut: number): { tip: Point; along: Point; at: number } | undefined {
  const n = segments.length, tip = last ? segments[n - 1]!.at(-1)! : segments[0]![0]!, edge = last ? n : 0;
  let along: Point | undefined, prior = 0;
  for (let j = 0; j < n; j++) {
    const index = last ? n - j - 1 : j, segment = segments[index]!;
    const begin = last ? segment.at(-1)! : segment[0]!, end = last ? segment[0]! : segment.at(-1)!;
    if (segment.length === 2) {
      if (distance(begin, end) < 1e-6) continue;
      // A short straight leg ends at its elbow. Repeated and collinear
      // rows, however, are still part of the same leg.
      if (along && prior && bendsAt(tip, begin, end, prior)) break;
      const away = distance(tip, end);
      if (away >= cut && away > prior) {
        const t = (cut - prior) / (away - prior);
        return { tip, along: end, at: cut ? index + (last ? 1 - t : t) : edge };
      }
      prior = away;
      along = end;
      continue;
    }
    if (!along) {
      for (let i = 1; i < segment.length; i++) {
        const p = segment[last ? segment.length - 1 - i : i]!;
        if (distance(tip, p) > 1e-6) { along = p; break; }
      }
      if (!cut && along) return { tip, along, at: edge };
    }
    const steps = segmentSteps(segment);
    for (let i = 1; i <= steps; i++) {
      const high = i / steps, away = distance(tip, pointAt(segment, last ? 1 - high : high));
      if (away >= cut && away > prior) {
        const t = crossing(segment, tip, last, cut, (i - 1) / steps, high, prior, away), u = last ? 1 - t : t;
        return { tip, along: closed && along ? along : pointAt(segment, u), at: index + u };
      }
      prior = away;
    }
  }
  return along && { tip, along, at: edge };
}

export interface CustomEnd {
  readonly back: number;
  draw(tip: Point, dx: number, dy: number): Item;
}

function drawEnd(piece: Subpath, last: boolean, kind: number, size: number, stroke: Stroke, custom: CustomEnd | undefined, items: Item[]): number {
  const shape = ENDS[kind], edge = last ? piece.segments.length : 0;
  if (!shape && !custom) return edge;
  const half = halfHeight(size, stroke.width), cut = custom?.back ?? (shape?.back ?? 0) * half;
  const side = nearEnd(piece, last, cut);
  if (!side) return last ? 0 : piece.segments.length;
  const { tip, along, at } = side, length = distance(tip, along);
  putEnd(items, stroke, shape, custom, half, tip, (along[0] - tip[0]) / length, (along[1] - tip[1]) / length);
  return at;
}

function putEnd(items: Item[], stroke: Stroke, shape: End | undefined, custom: CustomEnd | undefined, half: number, tip: Point, cos: number, sin: number): void {
  if (custom) items.push(custom.draw(tip, -cos, -sin));
  else if (shape) {
    const matrix: Matrix = [cos * half, sin * half, -sin * half, cos * half, tip[0], tip[1]];
    for (const part of shape.parts) {
      const path = transformPath(templateFor(part), matrix);
      if (part[0] === '*') items.push({ type: 'path', path, fill: stroke.paint });
      else {
        const { dash: _, ...outline } = stroke;
        items.push({ type: 'path', path, stroke: { ...outline, cap: 'round', join: 'round' }, ...(part[0] === 'o' && { fill: WHITE }) });
      }
    }
  }
}

function between(piece: Subpath, from: number, to: number): PathData {
  if (from === 0 && to === piece.segments.length) return pathOf(piece);
  const i = Math.floor(from), j = Math.ceil(to), segments = piece.segments.slice(i, j), a = from - i, b = to - (j - 1);
  if (a > 0) segments[0] = splitSegment(segments[0]!, a)[1];
  if (b < 1) {
    const last = segments.length - 1;
    segments[last] = splitSegment(segments[last]!, last ? b : (b - a) / (1 - a))[0];
  }
  return pathOf({ segments, closed: false });
}

export interface Ends {
  readonly begin: number;
  readonly beginSize: number;
  readonly end: number;
  readonly endSize: number;
  readonly customBegin?: CustomEnd;
  readonly customEnd?: CustomEnd;
}

// Most connectors have just one straight segment. Its direction, length
// and both cuts can be found together without splitting any curves.
function straight(path: PathData, a: Point, b: Point, stroke: Stroke, { begin, beginSize, end, endSize, customBegin, customEnd }: Ends, head: Stroke): Item[] {
  const length = distance(a, b);
  if (length < 1e-6) return [];
  const cos = (b[0] - a[0]) / length, sin = (b[1] - a[1]) / length;
  const first = ENDS[begin], last = ENDS[end], left = halfHeight(beginSize, stroke.width), right = halfHeight(endSize, stroke.width);
  const start = customBegin?.back ?? (first?.back ?? 0) * left, finish = customEnd?.back ?? (last?.back ?? 0) * right;
  const total = start + finish;
  let exposed = path;
  if (total > 0 && total <= length + 1e-8) {
    // An exact fit still leaves a very short stroke at the base of the head.
    const keep = Math.abs(total - length) < 1e-8 ? Math.min(length, Math.max(0.36, length / 100)) : 0;
    const from = start - (finish ? 0 : keep), to = finish - (finish ? keep : 0);
    exposed = [['M', a[0] + cos * from, a[1] + sin * from], ['L', b[0] - cos * to, b[1] - sin * to]];
  }
  const items: Item[] = [{ type: 'path', path: exposed, stroke }];
  if (first || customBegin) putEnd(items, head, first, customBegin, left, a, cos, sin);
  if (last || customEnd) putEnd(items, head, last, customEnd, right, b, -cos, -sin);
  return items;
}

function hasLength({ segments }: Subpath): boolean {
  const origin = segments[0]![0]!;
  for (const segment of segments) for (let i = 1; i < segment.length; i++) if (distance(origin, segment[i]!) > 1e-6) return true;
  return false;
}

// A MoveTo before or after the drawing can carry a tip of its own. It
// faces away from the next distinct point and cuts no length off the line.
function detached(path: PathData, piece: Subpath, last: boolean): Subpath | undefined {
  const edge = last ? piece.segments.at(-1)!.at(-1)! : piece.segments[0]![0]!;
  const outer = last ? path.at(-1)! : path[0]!;
  if (outer[0] === 'Z' || outer[1] === edge[0] && outer[2] === edge[1] && outer.length === 3) return undefined;
  let tip: Point | undefined;
  for (let i = 0; i < path.length; i++) {
    const cmd = path[last ? path.length - 1 - i : i]!;
    if (cmd[0] === 'Z') continue;
    const end: Point = cmd[0] === 'C' ? [cmd[5], cmd[6]] : cmd[0] === 'Q' ? [cmd[3], cmd[4]] : [cmd[1], cmd[2]];
    if (!tip) {
      if (distance(edge, end) < 1e-6) return undefined;
      tip = end;
    } else if (distance(tip, end) > 1e-6) return { segments: [last ? [end, tip] : [tip, end]], closed: false };
  }
  return undefined;
}

// One pair of heads per geometry section, even if the line has several
// parts. A section with NoFill can have them even when it closes.
export function lineWithEnds(path: PathData, stroke: Stroke, ends: Ends, head = stroke): Item[] {
  const { begin, beginSize, end: last, endSize, customBegin, customEnd } = ends;
  if (!ENDS[begin] && !ENDS[last] && !customBegin && !customEnd) return [{ type: 'path', path, stroke }];
  if (path.length === 2 && path[0]![0] === 'M' && path[1]![0] === 'L') return straight(path, [path[0]![1], path[0]![2]], [path[1]![1], path[1]![2]], stroke, ends, head);
  const pieces = subpaths(path).filter(hasLength);
  if (!pieces.length) return [];
  const items: Item[] = [], left: PathCommand[] = [];
  const first = pieces[0]!, final = pieces.at(-1)!;
  const before = detached(path, first, false), after = detached(path, final, true);
  const start = drawEnd(before ?? first, false, begin, beginSize, head, customBegin, items);
  const finish = drawEnd(after ?? final, true, last, endSize, head, customEnd, items);
  for (const piece of pieces) {
    const from = !before && piece === first ? start : 0, to = !after && piece === final ? finish : piece.segments.length;
    // Where setbacks overlap, Visio paints the full line behind the tips.
    for (const command of from < to ? between(piece, from, to) : pathOf(piece)) left.push(command);
  }
  return [...(left.length ? [{ type: 'path', path: left, stroke } as const] : []), ...items];
}

// The line gradient reaches to the farthest corner of a marker's design
// box. The curved open head, slant and dot use the boxes of 3, 13 and 41.
const reaches = new Map<End, number>();
export function reachOfEnd(kind: number, size: number, width: number): number {
  const marker = ENDS[kind === 7 ? 3 : kind === 23 ? 13 : kind === 42 ? 41 : kind];
  if (!marker) return 0;
  let reach = reaches.get(marker);
  if (reach === undefined) {
    const box = outlineBounds(marker.parts.flatMap(templateFor));
    reach = Math.hypot(Math.max(-box.x, box.x + box.width), Math.max(-box.y, box.y + box.height));
    reaches.set(marker, reach);
  }
  return reach * halfHeight(size, width);
}
