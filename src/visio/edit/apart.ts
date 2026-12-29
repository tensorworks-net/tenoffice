// Lines that run along each other, moved apart so that each can be followed. Only the middle pieces of a way can go aside: where
// it begins and ends is where the shapes are. Lines that come from the same place of a shape may share the way from there.
import type { Rect } from '../../core/paint/scene.ts';
import type { Point } from './route.ts';

export interface Lane {
  readonly points: readonly Point[];       // straight pieces, up and down or across
  readonly isFree: boolean;                // it may be moved. The others are only in the way
  readonly from?: string;                  // what it holds on to
  readonly to?: string;
}
export interface ApartOptions {
  readonly gap: readonly [x: number, y: number]; // between lines that go up and down, and between those that go across
  readonly around: readonly Rect[];        // shapes, which no line is moved into
  readonly all?: boolean;                  // also those that come from the same place
}

const FAR = 6;                             // how many places aside are tried on each side
const LEAST = 9, BESIDE = 4;               // points that are left in front of a shape for the arrow, and beside others

type Piece = { readonly lane: number; readonly at: number; readonly low: number; readonly high: number };
type Axis = 0 | 1;                         // which coordinate all of a piece has in common: 0 of one that goes up and down

const axisOf = (a: Point, b: Point): Axis | undefined => (Math.abs(a[0] - b[0]) < 0.02 ? (Math.abs(a[1] - b[1]) < 0.02 ? undefined : 0) : Math.abs(a[1] - b[1]) < 0.02 ? 1 : undefined);
const isSame = (a: Point | undefined, b: Point | undefined): boolean => a !== undefined && b !== undefined && Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;

// Whether two lines have one end in common. If they have both they are two between the same shapes, and have to be told apart.
function isRelated(a: Lane, b: Lane): boolean {
  const ends = (lane: Lane) => [[lane.from, lane.points[0]], [lane.to, lane.points.at(-1)]] as const;
  let shared = 0;
  for (const [shape, at] of ends(a)) for (const [other, there] of ends(b)) if (shape !== undefined && shape === other && isSame(at, there)) shared++;
  return shared === 1;
}

const piecesOf = (points: readonly Point[], lane: number): readonly (readonly Piece[])[] => {
  const all: [Piece[], Piece[]] = [[], []];
  for (let i = 1; i < points.length; i++) { const a = points[i - 1]!, b = points[i]!, axis = axisOf(a, b); if (axis !== undefined) all[axis].push({ lane, at: a[axis], low: Math.min(a[1 - axis]!, b[1 - axis]!), high: Math.max(a[1 - axis]!, b[1 - axis]!) }); }
  return all;
};

export const goesInto = ({ x, y, width, height }: Rect, a: Point, b: Point): boolean =>
  Math.max(a[0], b[0]) > x + 0.01 && Math.min(a[0], b[0]) < x + width - 0.01 && Math.max(a[1], b[1]) > y + 0.01 && Math.min(a[1], b[1]) < y + height - 0.01;

// The ways of all lanes, those that are free moved aside where they lie on others.
export function spreadApart(lanes: readonly Lane[], { gap, around, all = false }: ApartOptions): readonly (readonly Point[])[] {
  const ways = lanes.map(({ points }) => points), boxes = around.map(({ x, y, width, height }): Rect => ({ x: x - BESIDE, y: y - BESIDE, width: width + 2 * BESIDE, height: height + 2 * BESIDE })), pieces = ways.map(piecesOf), related = new Map<number, boolean>();
  const mayShare = (a: number, b: number): boolean => { if (all) return false; const key = a < b ? a * lanes.length + b : b * lanes.length + a; let known = related.get(key); if (known === undefined) related.set(key, known = isRelated(lanes[a]!, lanes[b]!)); return known; };
  const isTaken = (own: number, axis: Axis, at: number, low: number, high: number): boolean => pieces.some((others, lane) => lane !== own && others[axis]!.some((one) => Math.abs(one.at - at) < gap[axis] * 0.75 && one.low < high - 0.5 && one.high > low + 0.5 && !mayShare(own, lane)));
  const crossings = (own: number, points: readonly Point[]): number => {
    let count = 0;
    for (const [axis, mine] of piecesOf(points, own).entries()) for (const one of mine) for (const [lane, others] of pieces.entries()) if (lane !== own) for (const other of others[1 - axis]!) if (other.at > one.low && other.at < one.high && one.at > other.low && one.at < other.high) count++;
    return count;
  };
  for (const [own, { isFree }] of lanes.entries()) {
    if (!isFree) continue;
    for (let i = 1; i < ways[own]!.length - 2; i++) {
      const points = ways[own]!, a = points[i]!, b = points[i + 1]!, axis = axisOf(a, b);
      if (axis === undefined || !isTaken(own, axis, a[axis], Math.min(a[1 - axis]!, b[1 - axis]!), Math.max(a[1 - axis]!, b[1 - axis]!))) continue;
      let best: readonly Point[] | undefined, least = Infinity;
      for (let step = 1; step <= FAR; step++) for (const sign of [1, -1]) {
        const at = a[axis] + sign * step * gap[axis], put = (point: Point): Point => (axis === 0 ? [at, point[1]] : [point[0], at]), next = points.with(i, put(a)).with(i + 1, put(b));
        if (!isOpen(points, next, i, axis, boxes) || isTaken(own, axis, at, Math.min(a[1 - axis]!, b[1 - axis]!), Math.max(a[1 - axis]!, b[1 - axis]!))) continue;
        const cost = crossings(own, next) + step / 100 + (sign < 0 ? 0.001 : 0);
        if (cost < least) [best, least] = [next, cost];
      }
      if (best) { ways[own] = best; pieces[own] = piecesOf(best, own); }
    }
  }
  return ways;
}

// Whether a piece can go there: the pieces before and after it go on in the same direction, long enough where they lead to a
// shape, and none of the three gets into anything that the way did not go through before.
function isOpen(before: readonly Point[], after: readonly Point[], i: number, axis: Axis, around: readonly Rect[]): boolean {
  for (const [from, to, isLast] of [[i - 1, i, i === 1], [i + 1, i + 2, i + 2 === before.length - 1]] as const) {
    const old = before[to]![axis] - before[from]![axis], now = after[to]![axis] - after[from]![axis];
    if (Math.sign(old) !== Math.sign(now) || Math.abs(now) < (isLast ? Math.min(LEAST, Math.abs(old)) : 1)) return false;
  }
  return !around.some((box) => [i - 1, i, i + 1].some((k) => goesInto(box, after[k]!, after[k + 1]!)) && ![i - 1, i, i + 1].some((k) => goesInto(box, before[k]!, before[k + 1]!)));
}
