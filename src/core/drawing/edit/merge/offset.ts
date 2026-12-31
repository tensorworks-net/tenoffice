// The lines that run beside an outline at a distance, one on either side of it, as Visio's Offset draws them. Corners stay
// sharp and curves stay curves. Where a side has no room there is nothing: in a box that is narrower than twice the
// distance, or in a bend that is tighter than it.
//
// Every piece of the outline is moved aside, and the pieces are linked again: by a corner where they have come apart, and
// through the old corner where they overlap. What that makes crosses itself. In a closed outline that did not do so before
// the side is what this goes around the right way. In others the loops that come too near to the outline are taken out.
import type { PathData } from '../../../paint/scene.ts';
import { areaOf, distance, flattenSegment, pathOf as pathAlong, pointAt, reversed, splitSegment, subpaths, type Point, type Segment, type Subpath } from '../../geometry/path.ts';
import { arrange, cutCurves, TooMuch, type CurvePiece, type OutlineCurve } from './arrange.ts';
import { crossesItself } from './cut.ts';
import { isLine, straightened } from './curves.ts';
import { loopsOf, pathOf, segmentsAlong, startAtCorner, stepOf } from './outlines.ts';

const CLOSE = 0.005;                       // how far a curve may be from its true place, in points
const SMOOTH = 0.02;                       // pieces this near to each other go on without a corner
const SHARPEST = 10;                       // a corner that would reach out further than this many times the distance is cut off
const SLACK = 0.04;                        // what is nearer to the outline than the distance less this is wrong

// Of an outline that is drawn in one go. At most two paths, each of several parts if the outline splits it. Undefined if it
// would take too long.
export function outlinesBeside(path: PathData, by: number): PathData[] | undefined {
  try {
    return subpaths(path).flatMap((part) => besides(part, by));
  } catch (error) {
    if (error instanceof TooMuch) return undefined;
    throw error;
  }
}

function besides({ segments, closed }: Subpath, by: number): PathData[] {
  const drawn = segments.map(straightened).filter(isLong), start = drawn[0]?.[0];
  if (!start || !(by > 0)) return [];
  const isBack = closed || distance(start, drawn.at(-1)!.at(-1)!) < 1e-4, line = [start, ...drawn.flatMap((segment) => flattenSegment(segment, CLOSE))];
  const isCrossed = crossesItself(drawn), isNear = nearTo(measured(line), by - SLACK, isCrossed ? 4 * by : Infinity, isBack);
  if (isBack && !isCrossed) {
    const whole = { segments: drawn, closed: true }, round = areaOf(line) > 0 ? reversed(whole) : whole;
    return [by, -by].flatMap((aside): PathData[] => {
      const curves = movedAside(round, aside).map(({ segment }): OutlineCurve => ({ segment, outline: 0 }));
      const { points, edges } = arrange(curves, [{ area: 0, rule: 'backwards' }], ({ size }) => size > 0);
      const loops = loopsOf(edges.flatMap((edge) => (edge.left === edge.right ? [] : [stepOf(edge, edge.right)])), points, SMOOTH);
      // Rounding can leave something over where there was no room.
      const right = loops.filter(({ places }) => [0, 0.2, 0.4, 0.6, 0.8].filter((share) => isNear(places[Math.floor(share * places.length)]!, 0)).length < 3);
      return right.length ? [right.flatMap((loop) => pathOf(loop, points, curves))] : [];
    });
  }
  return [by, -by].flatMap((aside) => followed(movedAside({ segments: drawn, closed: isBack }, aside), isBack, isNear));
}

const isLong = (segment: Segment): boolean => segment.some((point) => distance(point, segment[0]!) > 1e-6);

// ---- moved aside ----

interface Moved {
  readonly segment: Segment;
  readonly from: number;                   // how far along the outline that was which it runs beside
  readonly to: number;
  readonly isLink?: true;                  // it only leads from one to the next
}

const turned = ([x, y]: Point, by: number): Point => [-y * by, x * by];
const plus = ([x, y]: Point, [dx, dy]: Point, times = 1): Point => [x + dx * times, y + dy * times];
const cross = ([ax, ay]: Point, [bx, by]: Point): number => ax * by - ay * bx;

// Which way it goes at its start, or at its end. A handle that is no longer than a rounding error points anywhere.
function heading(segment: Segment, isEnd: boolean): Point {
  const points = isEnd ? segment.toReversed() : segment, [x, y] = points[0]!, away = points.map((point) => distance(point, points[0]!));
  const [toX, toY] = points[Math.max(away.findIndex((far) => far > CLOSE), 0) || away.indexOf(Math.max(...away))]!, length = Math.hypot(toX - x, toY - y) * (isEnd ? -1 : 1);
  return [(toX - x) / length, (toY - y) / length];
}

const speeds = (segment: Segment): Segment => segment.slice(1).map(([x, y], i): Point => [(x - segment[i]![0]) * (segment.length - 1), (y - segment[i]![1]) * (segment.length - 1)]);
const cubic = (segment: Segment): Segment => {
  const [a, b, c] = segment;
  return segment.length === 3 ? [a!, [(a![0] + 2 * b![0]) / 3, (a![1] + 2 * b![1]) / 3], [(c![0] + 2 * b![0]) / 3, (c![1] + 2 * b![1]) / 3], c!] : segment;
};

// To the right of it for a positive distance. A curve has its handles stretched by as much as the line beside it is longer
// there, and is halved until that is near enough.
function aside(segment: Segment, by: number, depth = 0): Segment[] {
  if (!isLong(segment)) return [];
  const from = heading(segment, false), to = heading(segment, true);
  if (isLine(segment)) return [segment.map((point) => plus(point, turned(from, by)))];
  const curve = cubic(segment), speed = speeds(curve), bend = speeds(speed), length = curve.slice(1).reduce((sum, point, i) => sum + distance(point, curve[i]!), 0);
  const stretched = (at: 0 | 1): number => {
    const fast = speed[at * 2]!, much = Math.hypot(...fast);
    return much > length * 1e-3 ? 1 - (by * cross(fast, bend[at]!)) / much ** 3 : 1;
  };
  const start = plus(curve[0]!, turned(from, by)), end = plus(curve[3]!, turned(to, by));
  const moved: Segment = [start, plus(start, speed[0]!, stretched(0) / 3), plus(end, speed[2]!, -stretched(1) / 3), end];
  const isClose = [0.25, 0.5, 0.75].every((t) => {
    const [dx, dy] = pointAt(speed, t), much = Math.hypot(dx, dy);
    return much > 1e-9 && distance(pointAt(moved, t), plus(pointAt(curve, t), turned([dx / much, dy / much], by))) < CLOSE;
  });
  // Where it turns back in a point, there is an end to halving it.
  return isClose || depth > 9 || length < 4 * SMOOTH ? [moved] : splitSegment(curve, 0.5).flatMap((half) => aside(half, by, depth + 1));
}

function movedAside({ segments, closed }: Subpath, by: number): Moved[] {
  const all: Moved[] = [];
  let length = 0;
  for (const [i, segment] of segments.entries()) {
    const pieces = aside(segment, by).filter((piece) => piece.some((point) => distance(point, piece[0]!) > 1e-3)), before = segments[i - 1];
    if (before) corner(before, segment);
    const own = flattenSegment(segment).reduce(([sum, last], point) => [sum + distance(last, point), point] as const, [0, segment[0]!] as readonly [number, Point])[0];
    for (const [k, piece] of pieces.entries()) add(piece, length + own * k / pieces.length, length + own * (k + 1) / pieces.length);
    length += own;
  }
  const first = all[0]?.segment[0];
  if (closed && first) {
    corner(segments.at(-1)!, segments[0]!);
    const last = all.at(-1)!, end = last.segment.at(-1)!;
    if (distance(end, first) < 2 * SMOOTH) all[all.length - 1] = { ...last, segment: [...last.segment.slice(0, -1), first] };
    else add([end, first], length, length, true);
  }
  return all;

  // It begins where the last one ended. If that is not as good as there, something leads to it.
  function add(segment: Segment, from: number, to: number, isLink?: true): void {
    const end = all.at(-1)?.segment.at(-1), gap = end ? distance(end, segment[0]!) : 0;
    if (gap >= 2 * SMOOTH) all.push({ segment: [end!, segment[0]!], from, to: from, isLink: true });
    all.push({ segment: gap && gap < 2 * SMOOTH ? [end!, ...segment.slice(1)] : segment, from, to, ...(isLink && { isLink }) });
  }
  function through(points: readonly Point[], isLink?: true): void {
    for (const [i, point] of points.slice(1).entries()) if (distance(points[i]!, point) > 1e-9) add([points[i]!, point], length, length, isLink);
  }
  function corner(before: Segment, after: Segment): void {
    const middle = after[0]!, from = heading(before, true), to = heading(after, false), start = plus(middle, turned(from, by)), end = plus(middle, turned(to, by));
    if (distance(start, end) < SMOOTH) return;
    const same = from[0] * to[0] + from[1] * to[1];
    // At a tip as sharp as a needle the very ends of two curves do not tell on which side the inside is.
    const back = pointAt(before, 0.95), on = pointAt(after, 0.05), turn = (same < -0.99 ? cross([middle[0] - back[0], middle[1] - back[1]], [on[0] - middle[0], on[1] - middle[1]]) : cross(from, to)) * by;
    if (turn > 1e-9) through([start, middle, end], true);
    else if (Math.sqrt(2 / Math.max(1e-12, 1 + same)) > SHARPEST) {
      const far = Math.tan(Math.acos(Math.max(-1, same)) / 4) * Math.abs(by);
      through([start, plus(start, from, far), plus(end, to, -far), end]);
    } else through([start, plus(middle, plus(turned(from, by), turned(to, by)), 1 / (1 + same)), end]);
  }
}

// ---- what comes too near ----

interface Measured {
  readonly points: readonly Point[];
  readonly lengths: readonly number[];     // up to each point
}

function measured(points: readonly Point[]): Measured {
  let length = 0;
  return { points, lengths: points.map((point, i) => (length += i ? distance(points[i - 1]!, point) : 0)) };
}

// Whether a point is nearer than this to the outline, or to that part of it that is at most so far away along it.
function nearTo({ points, lengths }: Measured, least: number, within: number, closed: boolean): (point: Point, at: number) => boolean {
  const whole = lengths.at(-1)!;
  return ([x, y], at) => {
    for (let i = 1; i < points.length; i++) {
      const start = lengths[i - 1]!, end = lengths[i]!;
      if (Math.max(start - at, at - end) > within && (!closed || Math.min(at + whole - end, start + whole - at) > within)) continue;
      const [ax, ay] = points[i - 1]!, [bx, by] = points[i]!, dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < least) return true;
    }
    return false;
  };
}

// Goes along what was moved aside and takes out the loops that are mostly wrong, the smallest first.
function followed(moved: readonly Moved[], closed: boolean, isNear: (point: Point, at: number) => boolean): PathData[] {
  const curves = moved.map(({ segment }): OutlineCurve => ({ segment, outline: 0 })), { points, pieces } = cutCurves(curves);
  const all = pieces.map((piece) => {
    const { segment, from, to, isLink } = moved[piece.curve]!, middle = (piece.from + piece.to) / 2, length = distance(points[piece.a]!, points[piece.b]!);
    return { piece, length, isWrong: !!isLink || isNear(pointAt(segment, middle), from + (to - from) * middle) };
  });
  const right = all.filter(({ isWrong }) => !isWrong), longest = right.reduce((best, one) => (one.length > best.length ? one : best), right[0]!);
  if (!right.length) return [];
  const first = closed ? all.indexOf(longest) : 0, way: typeof all = [], passed = new Map<number, number>();
  for (const one of [...all.slice(first), ...all.slice(0, first)]) {
    if (!way.length) passed.set(one.piece.a, 0);
    way.push(one);
    const { b } = one.piece, back = passed.get(b);
    if (back !== undefined) {
      const loop = way.slice(back), length = loop.reduce((sum, part) => sum + part.length, 0), wrong = loop.reduce((sum, part) => sum + (part.isWrong ? part.length : 0), 0);
      if (wrong > length / 4) {
        for (const { piece } of loop.slice(0, -1)) if (passed.get(piece.b)! > back) passed.delete(piece.b);
        way.length = back;
      }
    }
    passed.set(b, way.length);
  }
  const chains: CurvePiece[][] = [];
  for (const { piece, isWrong } of way) {
    if (isWrong) continue;
    const chain = chains.at(-1);
    if (chain && (closed || chain.at(-1)!.b === piece.a)) chain.push(piece);
    else chains.push([piece]);
  }
  const made = chains.flatMap((chain) => {
    const segments = linked(segmentsAlong(chain.map(({ a, b, curve, from, to }) => stepOf({ from: a, to: b, stretches: [{ curve, from, to }] })), points, curves));
    if (closed) startAtCorner(segments);
    return pathAlong({ segments, closed });
  });
  return made.length ? [made] : [];
}

const linked = (segments: readonly Segment[]): Segment[] => segments.flatMap((segment, i) => {
  const before = segments[i - 1]?.at(-1);
  return before && distance(before, segment[0]!) > 1e-6 ? [[before, segment[0]!], segment] : [segment];
});
