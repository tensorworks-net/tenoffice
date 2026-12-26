// The way of a hand as a smooth line with few points. Between its corners the way is followed by cubic curves, each the one
// that lies nearest to all the places it stands for (least squares), and goes as far as one curve can. Where the next one takes
// over it goes on in the same direction.
import { distance, pointAt, type Segment } from '../../../geometry/path.ts';
import type { Node } from '../../points.ts';
import type { Point } from '../../transform.ts';

// Its nodes, never much farther from the hand than `tolerance`, in points. A closed way does not repeat its first place.
export function fitted(way: readonly Point[], tolerance: number, closed = false): Node[] {
  const rough = apart(way, tolerance / 2);
  if (rough.length < 3) return rough.map((at) => ({ at }));
  const { places, corners: found } = steadied(rough, tolerance, closed);
  // A closed one goes from its first corner around to the same, or from anywhere to there if it has none.
  const first = closed ? found[0] ?? 0 : 0, ring = [...places.slice(first), ...places.slice(0, first), places[first]!], track = trackOf(closed ? ring : places), end = track.at.length - 1;
  const stops = closed ? [...found.map((corner) => corner - first), end] : [0, ...found, end];
  if (closed && !found.length) stops.unshift(0);
  const seam = closed && !found.length ? seamOf(places, tolerance) : undefined;
  const nodes: { at: Point; in?: Point; out?: Point }[] = [{ at: track.at[0]! }];
  for (const [i, to] of stops.slice(1).entries()) {
    const from = stops[i]!;
    for (const [, out, into, at] of isStraight(track, from, to, tolerance) && !seam ? [[, , , track.at[to]!] as const] : curves(track, from, to, tolerance, seam)) {
      if (out) nodes.at(-1)!.out = out;
      nodes.push({ at: at!, ...(into && { in: into }) });
    }
  }
  if (closed) {
    const last = nodes.pop()!;             // where it began
    if (last.in) nodes[0]!.in = last.in;
  }
  return nodes;
}

// ---- the way ----

interface Track {
  readonly at: readonly Point[];
  readonly far: readonly number[];         // how far each is from the first, along the way
}

function trackOf(at: readonly Point[]): Track {
  const far = [0];
  for (let i = 1; i < at.length; i++) far.push(far[i - 1]! + distance(at[i - 1]!, at[i]!));
  return { at, far };
}

// Without those that are nearer to the one before than this. The last one stays, for there the hand has stopped.
function apart(way: readonly Point[], near: number): Point[] {
  const places: Point[] = [];
  for (const at of way) if (!places.length || distance(at, places.at(-1)!) >= near) places.push(at);
  const last = way.at(-1);
  if (last && places.length > 1 && last !== places.at(-1)) places[places.length - 1] = last;
  return places;
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];
const unit = (a: Point): Point => { const long = Math.hypot(...a) || 1; return [a[0] / long, a[1] / long]; };
const beside = (at: Point, way: Point, by: number): Point => [at[0] + way[0] * by, at[1] + way[1] * by];

function awayFrom(a: Point, b: Point, point: Point): number {
  const [dx, dy] = minus(b, a), long = Math.hypot(dx, dy), [x, y] = minus(point, a);
  return long ? Math.abs(x * dy - y * dx) / long : Math.hypot(x, y);
}

const isStraight = ({ at }: Track, from: number, to: number, tolerance: number): boolean => {
  for (let i = from + 1; i < to; i++) if (awayFrom(at[from]!, at[to]!, at[i]!) > tolerance) return false;
  return true;
};

// ---- corners, and what trembles between them ----

const LOOK = 8, LEAST = 3;                 // how far to either side a corner is seen: so many tolerances, and at least so many places
const SHARP = 50, SUDDEN = 0.78;           // it turns there by so many degrees at least, and by this share of them if one looks only half as far

interface Bend {
  readonly after: number;                  // the place before it
  readonly angle: number;
  readonly at: Point;
}

// A corner is where a line comes, turns, and a line goes on. In a narrow bend the way turns as well, but only half as much if one looks
// half as far. The hand was seldom looked at just when it was in the corner: that is where the two lines meet, which is put in. All
// other places are moved a little, onto the parabola nearest to their neighbors, for a mouse tells whole pixels.
function steadied(places: readonly Point[], tolerance: number, closed: boolean): { readonly places: readonly Point[]; readonly corners: readonly number[] } {
  const bends: Bend[] = [];
  for (const i of places.keys()) {
    const bend = bendAfter(places, i, LOOK * tolerance, tolerance, closed);
    if (bend && bend.angle > SHARP && (bendAfter(places, i, (LOOK / 2) * tolerance, tolerance, closed)?.angle ?? 0) > SUDDEN * bend.angle) bends.push(bend);
  }
  const corners = new Map<number, Bend>(); // the sharpest of those that are near each other
  for (const bend of bends.sort((a, b) => b.angle - a.angle)) {
    if ([...corners.values()].every(({ at }) => distance(at, bend.at) > (LOOK / 2) * tolerance)) corners.set(bend.after, bend);
  }
  const result: Point[] = [], found: number[] = [];
  for (const i of places.keys()) {
    const corner = corners.get(i);
    result.push(steady(places, i, tolerance, closed, corners));
    if (corner) found.push(result.push(corner.at) - 1);
  }
  return { places: result, corners: found };
}

// How the way turns between a place and the next, from the line nearest to those before to the line nearest to those behind.
function bendAfter(places: readonly Point[], i: number, look: number, tolerance: number, closed: boolean): Bend | undefined {
  const before = lineFrom(places, i, -1, look, tolerance, closed), after = before && lineFrom(places, i + 1, 1, look, tolerance, closed);
  if (!before || !after) return undefined;
  const into: Point = [-before.way[0], -before.way[1]], out = after.way, across = into[0] * out[1] - into[1] * out[0], [x, y] = minus(after.at, before.at);
  const at = beside(before.at, into, across ? (x * out[1] - y * out[0]) / across : 0), here = places[i]!, next = places[(i + 1) % places.length]!, wide = distance(here, next) + tolerance;
  return distance(at, here) <= wide && distance(at, next) <= wide ? { after: i, angle: (Math.acos(Math.max(-1, Math.min(1, dot(into, out)))) * 180) / Math.PI, at } : undefined;
}

// The line nearest to the places from one on, for so far; none if they are not in a line.
function lineFrom(places: readonly Point[], from: number, step: 1 | -1, look: number, tolerance: number, closed: boolean): { readonly at: Point; readonly way: Point } | undefined {
  const count = places.length, some: Point[] = [];
  for (let k = from, long = 0; long < look || some.length < LEAST; k += step) {
    const place = closed ? places[(k + count) % count] : places[k];
    if (!place || some.length > count / 2) return undefined;
    if (some.length) long += distance(some.at(-1)!, place);
    some.push(place);
  }
  const at: Point = [some.reduce((sum, [x]) => sum + x, 0) / some.length, some.reduce((sum, [, y]) => sum + y, 0) / some.length];
  let xx = 0, xy = 0, yy = 0;
  for (const place of some) { const [x, y] = minus(place, at); xx += x * x; xy += x * y; yy += y * y; }
  const angle = Math.atan2(2 * xy, xx - yy) / 2, along: Point = [Math.cos(angle), Math.sin(angle)], way: Point = dot(along, minus(some.at(-1)!, some[0]!)) < 0 ? [-along[0], -along[1]] : along;
  return some.every((place) => Math.abs(dot([way[1], -way[0]], minus(place, at))) <= 1.5 * tolerance) ? { at, way } : undefined;
}

const BESIDE = 4;                          // so many neighbors on either side, but none behind a corner

function steady(places: readonly Point[], i: number, tolerance: number, closed: boolean, corners: ReadonlyMap<number, unknown>): Point {
  const count = places.length, some = new Map([[0, places[i]!]]);
  if (count <= 2 * BESIDE || (!closed && (i === 0 || i === count - 1))) return places[i]!;
  for (const step of [1, -1] as const) {
    for (let n = 1, k = i + step; n <= BESIDE; n++, k += step) {
      const j = closed ? (k + count) % count : k, place = places[j];
      if (!place || corners.has(step > 0 ? (j - 1 + count) % count : j)) break;
      some.set(step * n, place);
    }
  }
  if (some.size < 5) return places[i]!;
  // The constant of the parabola: how far along is counted from here.
  const here = places[i]!, far = new Map([[0, 0]]);
  for (const step of [1, -1]) for (let n = 1; some.has(step * n); n++) far.set(step * n, far.get(step * (n - 1))! + step * distance(some.get(step * n)!, some.get(step * (n - 1))!));
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  const sums = [[0, 0], [0, 0], [0, 0]] as [number, number][];
  for (const [n, place] of some) {
    const s = far.get(n)!, off = minus(place, here);
    s0++; s1 += s; s2 += s * s; s3 += s ** 3; s4 += s ** 4;
    for (const [power, sum] of sums.entries()) { sum[0] += s ** power * off[0]; sum[1] += s ** power * off[1]; }
  }
  const a = s2 * s4 - s3 * s3, b = s1 * s4 - s2 * s3, c = s1 * s3 - s2 * s2, whole = s0 * a - s1 * b + s2 * c;
  if (Math.abs(whole) < 1e-9 * s0 * s2 * s4) return here;
  const off = ([0, 1] as const).map((k) => (sums[0]![k] * a - sums[1]![k] * b + sums[2]![k] * c) / whole) as [number, number], long = Math.hypot(...off);
  return beside(here, off, Math.min(1, tolerance / (long || 1)));
}

// ---- curves ----

// Which way it goes at a place: along the parabola that lies nearest to the places around it, from one place to another.
function wayAt({ at, far }: Track, i: number, from: number, to: number, reach: number): Point {
  let s2 = 0, s3 = 0, s4 = 0;
  const first: [number, number] = [0, 0], second: [number, number] = [0, 0];
  const look = (step: 1 | -1): void => {
    for (let k = i + step; k >= from && k <= to; k += step) {
      const s = far[k]! - far[i]!, [x, y] = minus(at[k]!, at[i]!);
      if (Math.abs(s) > reach && Math.abs(k - i) > 2) return;
      s2 += s * s; s3 += s ** 3; s4 += s ** 4;
      first[0] += s * x; first[1] += s * y; second[0] += s * s * x; second[1] += s * s * y;
    }
  };
  look(1);
  look(-1);
  const across = s2 * s4 - s3 * s3;
  return unit(across > 1e-9 * s2 * s4 ? [(first[0] * s4 - second[0] * s3) / across, (first[1] * s4 - second[1] * s3) / across] : first);
}

const REACH = 12;                          // tolerances to either side of a place that say which way it goes there

// Of a closed way without corners, where it begins and ends.
function seamOf(places: readonly Point[], tolerance: number): Point {
  const some = Math.min(places.length - 1, 64), track = trackOf([...places.slice(-some), ...places.slice(0, some + 1)]);
  return wayAt(track, some, 0, 2 * some, REACH * tolerance);
}

type Cubic = readonly [Point, Point, Point, Point];

function curves(track: Track, from: number, to: number, tolerance: number, seam?: Point): Cubic[] {
  const reach = REACH * tolerance, way = (i: number): Point => wayAt(track, i, from, to, reach);
  const last = seam ?? way(to), made: Cubic[] = [];
  let at = from, out = seam ?? way(from), step = 8;
  while (at < to) {
    // Twice as far each time while it goes, then between the farthest that did and the nearest that did not.
    const until = (end: number): Cubic | undefined => { const { curve, away } = fit(track, at, end, out, end === to ? last : way(end), tolerance); return away <= tolerance ? curve : undefined; };
    let good = at + 1, bad = to + 1, best: Cubic | undefined;
    for (let end = Math.min(to, at + step); ; end = Math.min(to, bad > to ? at + 2 * (end - at) : (good + bad) >> 1)) {
      const curve = until(end);
      if (curve) [good, best] = [end, curve];
      else bad = end;
      if (good === to || bad - good < 2) break;
    }
    made.push(best ?? fit(track, at, good, out, good === to ? last : way(good), tolerance).curve);
    step = Math.max(4, good - at);
    out = way(good);
    at = good;
  }
  return made;
}

const ROUNDS = 6;

// The curve between two places that begins and ends in given directions and is nearest to all between them.
function fit({ at, far }: Track, from: number, to: number, out: Point, into: Point, tolerance: number): { readonly curve: Cubic; readonly away: number } {
  const start = at[from]!, end = at[to]!, long = far[to]! - far[from]!, back: Point = [-into[0], -into[1]], usual = distance(start, end) / 3;
  let shares = Array.from({ length: to - from + 1 }, (_, i) => (long ? (far[from + i]! - far[from]!) / long : 0));
  let best: ReturnType<typeof fit> | undefined;
  for (let round = 0; round < ROUNDS; round++) {
    // How far its control points are from its ends, by two equations.
    let aa = 0, ab = 0, bb = 0, ax = 0, bx = 0;
    const same = dot(out, back);
    for (let i = 1; i < shares.length - 1; i++) {
      const t = shares[i]!, s = 1 - t, one = 3 * s * s * t, two = 3 * s * t * t, near = s * s * s + one, next = two + t * t * t, place = at[from + i]!;
      const rest: Point = [place[0] - near * start[0] - next * end[0], place[1] - near * start[1] - next * end[1]];
      aa += one * one; ab += one * two * same; bb += two * two;
      ax += one * dot(out, rest); bx += two * dot(back, rest);
    }
    const across = aa * bb - ab * ab, a = across > 1e-12 ? (ax * bb - bx * ab) / across : 0, b = across > 1e-12 ? (bx * aa - ax * ab) / across : 0;
    const isSensible = a > 0.05 * usual && b > 0.05 * usual && a < 3 * long && b < 3 * long;
    const curve: Cubic = [start, beside(start, out, isSensible ? a : usual), beside(end, back, isSensible ? b : usual), end];
    let away = 0;
    const next = shares.map((t, i) => {
      if (!i || i === shares.length - 1) return t;
      const place = at[from + i]!, here = pointAt(curve, t), gone = distance(here, place);
      away = Math.max(away, gone);
      return nearer(curve, t, minus(here, place));
    });
    if (!best || away < best.away) best = { curve, away };
    if (best.away <= tolerance || away > 6 * tolerance) break;
    shares = next;
  }
  return best!;
}

// Where on the curve a place is that is so far off at `t`: one step of Newton's.
function nearer(curve: Segment, t: number, off: Point): number {
  const first = curve.slice(1).map((point, i): Point => { const [x, y] = minus(point, curve[i]!); return [3 * x, 3 * y]; });
  const second = first.slice(1).map((point, i): Point => { const [x, y] = minus(point, first[i]!); return [2 * x, 2 * y]; });
  const speed = pointAt(first, t), turn = pointAt(second, t), down = dot(speed, speed) + dot(off, turn);
  return down > 0 ? Math.min(1, Math.max(0, t - dot(off, speed) / down)) : t;
}
