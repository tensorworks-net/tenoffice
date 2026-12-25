// What merging outlines needs to know about lines and Bézier curves: where a point is on one, a stretch of one, and where
// exactly two cross.
import { distance, splitSegment, type Point, type Segment } from '../../geometry/path.ts';

export const isLine = (segment: Segment): boolean => segment.length === 2;

export function pointAt(segment: Segment, t: number): Point {
  if (t <= 0) return segment[0]!;
  if (t >= 1) return segment.at(-1)!;
  const s = 1 - t;
  const by = segment.length === 2 ? [s, t] : segment.length === 3 ? [s * s, 2 * s * t, t * t] : [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  let x = 0, y = 0;
  for (let i = 0; i < by.length; i++) {
    x += by[i]! * segment[i]![0];
    y += by[i]! * segment[i]![1];
  }
  return [x, y];
}

// Which way it goes at t, and how fast.
function speedAt(segment: Segment, t: number): Point {
  const degree = segment.length - 1, steps = segment.slice(1).map(([x, y], i): Point => [(x - segment[i]![0]) * degree, (y - segment[i]![1]) * degree]);
  return steps.length === 1 ? steps[0]! : pointAt(steps, t);
}

// The part from one place to another, backwards if the second comes first.
export function stretch(segment: Segment, from: number, to: number): Segment {
  if (from > to) return stretch(segment, to, from).toReversed();
  const until = to >= 1 ? segment : splitSegment(segment, to)[0];
  return from <= 0 || to <= 0 ? until : splitSegment(until, from / to)[1];
}

const LOOKS = 12;

// The place on a curve nearest to a point.
export function nearest(segment: Segment, point: Point): { readonly t: number; readonly away: number } {
  let best = 0, away = Infinity;
  for (let i = 0; i <= LOOKS; i++) {
    const far = distance(pointAt(segment, i / LOOKS), point);
    if (far < away) [best, away] = [i / LOOKS, far];
  }
  for (let step = 1 / LOOKS / 2; step > 1e-10; step /= 2) {
    for (const t of [Math.max(0, best - step), Math.min(1, best + step)]) {
      const far = distance(pointAt(segment, t), point);
      if (far < away) [best, away] = [t, far];
    }
  }
  return { t: best, away };
}

// Where two cross, from a guess at the place on each; undefined if there is nothing exact near it, as where they only touch.
export function crossing(a: Segment, atA: number, b: Segment, atB: number, within: number): Point | undefined {
  const start = pointAt(a, atA);
  let t = atA, s = atB;
  for (let i = 0; i < 8; i++) {
    const [ax, ay] = pointAt(a, t), [bx, by] = pointAt(b, s), [dx, dy] = speedAt(a, t), [ex, ey] = speedAt(b, s), turn = dx * ey - dy * ex;
    if (Math.abs(turn) < 1e-9 * (Math.hypot(dx, dy) * Math.hypot(ex, ey) || 1)) return undefined;
    t = Math.min(1, Math.max(0, t + ((bx - ax) * ey - (by - ay) * ex) / turn));
    s = Math.min(1, Math.max(0, s + ((bx - ax) * dy - (by - ay) * dx) / turn));
  }
  const point = pointAt(a, t);
  return distance(point, pointAt(b, s)) < 1e-6 && distance(point, start) < within ? point : undefined;
}

// A curve all of whose points are in order on a line is one.
export function straightened(segment: Segment): Segment {
  if (isLine(segment)) return segment;
  const a = segment[0]!, b = segment.at(-1)!, length = distance(a, b);
  if (!length) return segment;
  const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  let last = 0;
  for (const [x, y] of segment.slice(1)) {
    const along = (x - a[0]) * dx + (y - a[1]) * dy, aside = (x - a[0]) * dy - (y - a[1]) * dx;
    if (Math.abs(aside) > 1e-4 || along < last - 1e-6) return segment;
    last = along;
  }
  return [a, b];
}
