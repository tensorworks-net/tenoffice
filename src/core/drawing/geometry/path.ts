// What is done to outlines: moved, cut short, set apart, made into straight pieces, and measured from a point.
import type { PathCommand, PathData, Rect } from '../../paint/scene.ts';

export type Point = readonly [x: number, y: number];

// ---- pieces ----

// A straight line of two points, or a Bézier curve of three or four.
export type Segment = readonly Point[];
export interface Subpath {
  readonly segments: readonly Segment[];
  readonly closed: boolean;                // the last segment leads back to the start
}

const SAME = 1e-6;                         // closer than this, two points are one

export function subpaths(path: PathData): Subpath[] {
  const found: Subpath[] = [];
  let segments: Segment[] = [], start: Point = [0, 0], at: Point = [0, 0];
  const finish = (closed: boolean): void => {
    if (segments.length) found.push({ segments, closed });
    segments = [];
  };
  for (const command of path) {
    switch (command[0]) {
      case 'M':
        finish(false);
        start = at = [command[1], command[2]];
        continue;
      case 'L': segments.push([at, [command[1], command[2]]]); break;
      case 'Q': segments.push([at, [command[1], command[2]], [command[3], command[4]]]); break;
      case 'C': segments.push([at, [command[1], command[2]], [command[3], command[4]], [command[5], command[6]]]); break;
      case 'Z':
        if (distance(at, start) > SAME) segments.push([at, start]);
        finish(true);
        at = start;
        continue;
    }
    at = segments.at(-1)!.at(-1)!;
  }
  finish(false);
  return found;
}

export function pathOf({ segments, closed }: Subpath): PathData {
  const path: PathCommand[] = [['M', ...segments[0]![0]!]];
  for (const segment of segments) {
    const b = segment[1]!, c = segment[2], d = segment[3];
    if (!c) path.push(['L', b[0], b[1]]);
    else if (!d) path.push(['Q', b[0], b[1], c[0], c[1]]);
    else path.push(['C', b[0], b[1], c[0], c[1], d[0], d[1]]);
  }
  if (closed) path.push(['Z']);
  return path;
}

const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// By de Casteljau: the part before t, and the part after it.
export function splitSegment(segment: Segment, t: number): readonly [Segment, Segment] {
  const before: Point[] = [], after: Point[] = [];
  let points = segment;
  while (points.length) {
    before.push(points[0]!);
    after.unshift(points.at(-1)!);
    points = points.slice(1).map((point, i) => between(points[i]!, point, t));
  }
  return [before, after];
}

// Few enough straight pieces for the eye not to notice: a tenth of a point at most from the curve.
export function segmentSteps(segment: Segment, tolerance = 0.1): number {
  if (segment.length === 2) return 1;
  let bend = 0;
  for (let i = 2; i < segment.length; i++) {
    bend = Math.max(bend, Math.hypot(segment[i - 2]![0] - 2 * segment[i - 1]![0] + segment[i]![0], segment[i - 2]![1] - 2 * segment[i - 1]![1] + segment[i]![1]));
  }
  const degree = segment.length - 1;
  return Math.min(200, Math.max(1, Math.ceil(Math.sqrt((degree * (degree - 1) * bend) / (8 * tolerance)))));
}

export function flattenSegment(segment: Segment, tolerance = 0.1): Point[] {
  if (segment.length === 2) return [segment[1]!];
  const count = segmentSteps(segment, tolerance);
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? segment.at(-1)! : pointAt(segment, (i + 1) / count)));
}

export function pointAt(segment: Segment, t: number): Point {
  if (t <= 0) return segment[0]!;
  if (t >= 1) return segment.at(-1)!;
  const s = 1 - t, a = segment[0]!, b = segment[1]!, c = segment[2], d = segment[3];
  if (!c) return [s * a[0] + t * b[0], s * a[1] + t * b[1]];
  if (!d) {
    const p = s * s, q = 2 * s * t, r = t * t;
    return [p * a[0] + q * b[0] + r * c[0], p * a[1] + q * b[1] + r * c[1]];
  }
  const p = s * s * s, q = 3 * s * s * t, r = 3 * s * t * t, u = t * t * t;
  return [p * a[0] + q * b[0] + r * c[0] + u * d[0], p * a[1] + q * b[1] + r * c[1] + u * d[1]];
}

export interface Polyline {
  readonly points: readonly Point[];       // a closed one does not repeat its first
  readonly closed: boolean;
}

export const flatten = (path: PathData, tolerance?: number): Polyline[] => subpaths(path).map(({ segments, closed }) => {
  const points = [segments[0]![0]!, ...segments.flatMap((segment) => flattenSegment(segment, tolerance))];
  const distinct = points.filter((point, i) => i === 0 || distance(point, points[i - 1]!) > SAME);
  if (closed && distinct.length > 1 && distance(distinct[0]!, distinct.at(-1)!) <= SAME) distinct.pop();
  return { points: distinct, closed };
});

export const distance = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

// The box around the outline itself, which the control points of its curves may be far outside of (`pathBounds` has them in it).
export function outlineBounds(path: PathData): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let x = 0, y = 0, startX = 0, startY = 0;
  const look = (u: number, v: number): void => { left = Math.min(left, u); top = Math.min(top, v); right = Math.max(right, u); bottom = Math.max(bottom, v); };
  for (const part of path) {
    switch (part[0]) {
      case 'M': startX = x = part[1]; startY = y = part[2]; break;
      case 'Z': x = startX; y = startY; continue;
      case 'L': x = part[1]; y = part[2]; break;
      case 'Q':
        turnings([[x, y], [part[1], part[2]], [part[3], part[4]]], look);
        x = part[3]; y = part[4]; break;
      case 'C':
        turnings([[x, y], [part[1], part[2]], [part[3], part[4]], [part[5], part[6]]], look);
        x = part[5]; y = part[6]; break;
    }
    look(x, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Where a curve goes neither left nor right, or neither up nor down.
function turnings(segment: Segment, look: (x: number, y: number) => void): void {
  const at = (t: number): void => { if (t > 0 && t < 1) { const [x, y] = pointAt(segment, t); look(x, y); } };
  for (let k = 0; k < 2; k++) {
    const a = segment[1]![k]! - segment[0]![k]!, b = segment[2]![k]! - segment[1]![k]!;
    if (segment.length === 3) { if (a !== b) at(a / (a - b)); continue; }
    const c = segment[3]![k]! - segment[2]![k]!;
    if ((a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0)) continue;
    const square = a - 2 * b + c, under = b * b - a * c;
    if (square === 0) { if (a !== b) at(a / (2 * (a - b))); continue; }
    if (under < 0) continue;
    // Get the smaller root from the product. Subtracting two nearly
    // identical values loses the extremum of a nearly quadratic cubic.
    const q = a - b + (a >= b ? 1 : -1) * Math.sqrt(under);
    at(q / square);
    if (q) at(a / q);
  }
}

// Of a closed polygon: positive if it goes round clockwise, as one sees it with y downwards.
export function areaOf(points: readonly Point[]): number {
  let area = 0, [fromX, fromY] = points.at(-1) ?? [0, 0];
  for (const [x, y] of points) {
    area += fromX * y - x * fromY;
    [fromX, fromY] = [x, y];
  }
  return area / 2;
}

// ---- cutting short ----

// Takes this much off the start of an open subpath, measured along it. Something always remains.
export function trimStart({ segments, closed }: Subpath, length: number): Subpath {
  let left = length;
  for (const [index, segment] of segments.entries()) {
    const points = [segment[0]!, ...flattenSegment(segment)];
    for (let i = 1; i < points.length; i++) {
      const step = distance(points[i - 1]!, points[i]!);
      if (step > left && step > 0) return { segments: [splitSegment(segment, (i - 1 + left / step) / (points.length - 1))[1], ...segments.slice(index + 1)], closed };
      left -= step;
    }
  }
  return { segments: [splitSegment(segments.at(-1)!, 0.99)[1]], closed };
}

export const reversed = ({ segments, closed }: Subpath): Subpath => ({ segments: segments.map((segment) => segment.toReversed()).reverse(), closed });

export const trimEnd = (subpath: Subpath, length: number): Subpath => reversed(trimStart(reversed(subpath), length));

// The place this far along a subpath from its start; its end if it is shorter.
export function pointAlong({ segments }: Subpath, length: number): Point {
  let left = length, at = segments[0]![0]!;
  for (const point of segments.flatMap((segment) => flattenSegment(segment))) {
    const step = distance(at, point);
    if (step > left && step > 0) return between(at, point, left / step);
    left -= step;
    at = point;
  }
  return at;
}

// ---- side by side ----

// The line that runs beside another, to its right for a positive distance (seen along it, y downwards).
export function offsetPolyline({ points, closed }: Polyline, by: number): PathData {
  const count = points.length;
  if (count < 2) return [];
  const normal = (i: number): Point | undefined => {
    if (!closed && (i < 0 || i >= count - 1)) return undefined;
    const a = points[(i + count) % count]!, b = points[(i + 1) % count]!, length = distance(a, b) || 1;
    return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  };
  const out = points.flatMap(([x, y], i): PathCommand[] => {
    const before = normal(i - 1) ?? normal(i)!, after = normal(i) ?? before;
    const across: Point = [before[0] + after[0], before[1] + after[1]], share = 2 / Math.max(across[0] ** 2 + across[1] ** 2, 0.25); // sharp corners are cut off
    return [[i ? 'L' : 'M', x + across[0] * share * by, y + across[1] * share * by]];
  });
  return closed ? [...out, ['Z']] : out;
}

// Outlines moved outward: whichever way the first of them goes round, its left or right is that for the holes in it too.
export function outset(path: PathData, by: number): PathData {
  const lines = flatten(path, 0.05), side = areaOf(lines[0]?.points ?? []) < 0 ? by : -by;
  return lines.flatMap((line) => offsetPolyline(line, side));
}

// ---- where a point is ----

// Whether a point is inside, by the nonzero rule unless another is asked for. Open subpaths count as closed.
export function isInside(lines: readonly Polyline[], [x, y]: Point, rule: 'nonzero' | 'evenodd' = 'nonzero'): boolean {
  let winding = 0, crossings = 0;
  for (const { points } of lines) {
    let [ax, ay] = points.at(-1)!;
    for (const [bx, by] of points) {
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) {
        winding += by > ay ? 1 : -1;
        crossings++;
      }
      [ax, ay] = [bx, by];
    }
  }
  return rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0;
}

// The same outlines, going round so that one in another is a hole in it by the nonzero rule, as it is by the other rule.
export function alternating(path: PathData): PathData {
  const parts = subpaths(path);
  if (parts.length < 2 || parts.length > MANY) return path;
  const lines = parts.map((part) => flatten(pathOf(part))[0]!);
  let isTurned = false;
  const turned = parts.map((part, i) => {
    const { points } = lines[i]!, some = [0, 0.25, 0.5, 0.75].map((share) => points[Math.floor(share * points.length)]!); // of which one may lie on another line
    const depth = lines.filter((line, j) => j !== i && some.filter((point) => isInside([line], point)).length > 2).length;
    if (areaOf(points) >= 0 === (depth % 2 === 0)) return part;
    isTurned = true;
    return reversed(part);
  });
  return isTurned ? turned.flatMap(pathOf) : path;
}
const MANY = 300;

export function distanceTo(lines: readonly Polyline[], point: Point): number {
  let least = Infinity;
  for (const { points, closed } of lines) {
    if (points.length === 1) least = Math.min(least, distance(points[0]!, point));
    for (let i = closed ? 0 : 1; i < points.length; i++) least = Math.min(least, toSegment(points[(i || points.length) - 1]!, points[i]!, point));
  }
  return least;
}

function toSegment(a: Point, b: Point, point: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length)) : 0;
  return distance([a[0] + dx * t, a[1] + dy * t], point);
}
