// Cuts outlines into edges that meet only at their ends, and says for each edge which areas there are on either side of it.
// Everything that merging shapes does is reading this off.
//
// Curves are followed in steps too short to be seen, and each step remembers which stretch of which curve it is, so that the
// curves can be put together again. What makes it hold when edges touch, lie on each other or cross in one point: points
// nearer to each other than TOGETHER become one, an edge passing that near by a point goes through it, and this is repeated
// until there is nothing left to cut. Points are on a grid so fine that the sums on which decisions rest have no rounding.
import { distance, flattenSegment, pointAt, type Point, type Segment } from '../../geometry/path.ts';
import { crossing, isLine, nearest, stretch } from './curves.ts';

export interface OutlineCurve {
  readonly segment: Segment;
  readonly outline: number;                // which outline it is a part of
}

export interface Outline {
  readonly area: number;                   // an area is where any of its outlines goes around
  readonly rule: 'nonzero' | 'evenodd' | 'backwards'; // the last: only where it goes around counterclockwise, as one sees it
}

// A stretch of a curve, from one place on it to another.
export interface Stretch {
  readonly curve: number;
  readonly from: number;
  readonly to: number;
}

export interface Edge<T> {
  readonly from: number;                   // points
  readonly to: number;
  readonly stretches: readonly Stretch[];  // all curves that run here, in the direction of the edge
  readonly left: T;                        // what is made of the areas at its left hand
  readonly right: T;                       // and at its right hand: below an edge that goes to the right
}

export interface Arrangement<T> {
  readonly points: readonly Point[];
  readonly edges: readonly Edge<T>[];
}

const TOGETHER = 1 / 256;                  // of a point, unless another is asked for. The next two get finer with it
const ON_CURVE = 0.02;                     // two curves this near to each other all along are meant to be the same
const STEP = 0.01;                         // how far the steps are from the curve at most
const FINEST = 14, BITS = 24;              // the grid's: 2^-14 of a point, unless the drawing is too large for that

// A part of a curve between two points where something meets it, or just a step along it.
export interface CurvePiece extends Stretch {
  readonly a: number;                      // points
  readonly b: number;
  readonly outline: number;
}
interface Piece extends CurvePiece {
  readonly isNew: boolean;
}

// What an application would have to stand still for: some seconds' work. A slide full of ovals that overlap is far below it.
const MOST_CURVES = 20_000, MOST_PIECES = 250_000, MOST_PAIRS = 40_000_000;
export class TooMuch extends Error {}

// `read` is asked what to make of the areas that a place is in. Throws `TooMuch` rather than go on for minutes.
export function arrange<T>(curves: readonly OutlineCurve[], outlines: readonly Outline[], read: (inside: ReadonlySet<number>) => T, together?: number): Arrangement<T> {
  const { points, pieces } = cut(curves, together);
  return { points: points.exact, edges: surrounded(joined(pieces).filter(({ times }) => times.size), points, outlines, read) };
}

// The curves alone, cut where they meet: each in its own order and direction, those that lie on each other as often as they are there.
export function cutCurves(curves: readonly OutlineCurve[], together?: number): { readonly points: readonly Point[]; readonly pieces: readonly CurvePiece[] } {
  const { points, pieces } = cut(curves, together);
  return { points: points.exact, pieces };
}

function cut(curves: readonly OutlineCurve[], together = TOGETHER): { points: Points; pieces: Piece[] } {
  if (curves.length > MOST_CURVES) throw new TooMuch();
  const points = new Points(curves, together), spent = { pairs: 0 };
  let pieces = polylines(curves, points);
  for (let round = 0; round < 40; round++) {
    if (pieces.length > MOST_PIECES) throw new TooMuch();
    const cuts = cutsOf(pieces, curves, points, spent);
    if (!cuts.size) break;
    pieces = pieces.flatMap((piece, i): Piece[] => {
      const own = cuts.get(i);
      return own ? divided(piece, own) : [piece.isNew ? { ...piece, isNew: false } : piece];
    });
  }
  return { points, pieces };
}

// ---- points ----

class Points {
  readonly exact: Point[] = [];
  readonly x: number[] = [];               // on the grid
  readonly y: number[] = [];
  readonly near: number;                   // on the grid
  readonly onCurve: number;
  readonly step: number;
  readonly #scale: number;
  readonly #cells = new Map<number, number[]>();

  constructor(curves: readonly OutlineCurve[], together: number) {
    const fine = Math.min(1, together / TOGETHER);
    this.onCurve = ON_CURVE * fine;
    this.step = STEP * fine;
    let most = 1;
    for (const { segment } of curves) for (const [x, y] of segment) most = Math.max(most, Math.abs(x), Math.abs(y));
    this.#scale = 2 ** Math.min(FINEST, BITS - Math.ceil(Math.log2(most)));
    this.near = Math.max(2, together * this.#scale);
  }

  // The number of the point here, which is one that was there before if it is near enough.
  at(point: Point): number {
    const x = Math.round(point[0] * this.#scale), y = Math.round(point[1] * this.#scale), column = Math.floor(x / this.near), row = Math.floor(y / this.near);
    let best = -1, away = this.near;
    for (let i = column - 1; i <= column + 1; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        for (const known of this.#cells.get(cell(i, j)) ?? []) {
          const far = Math.hypot(this.x[known]! - x, this.y[known]! - y);
          if (far <= away) [best, away] = [known, far];
        }
      }
    }
    if (best >= 0) return best;
    const number = this.exact.push(point) - 1, key = cell(column, row), others = this.#cells.get(key);
    this.x.push(x);
    this.y.push(y);
    if (others) others.push(number);
    else this.#cells.set(key, [number]);
    return number;
  }
}

const cell = (column: number, row: number): number => (column + 2 ** 25) * 2 ** 26 + row + 2 ** 25;

// ---- curves in steps ----

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const boxOf = (segment: Segment, room: number): Box => {
  const xs = segment.map(([x]) => x), ys = segment.map(([, y]) => y);
  return { left: Math.min(...xs) - room, top: Math.min(...ys) - room, right: Math.max(...xs) + room, bottom: Math.max(...ys) + room };
};
const isIn = ({ left, top, right, bottom }: Box, [x, y]: Point): boolean => x >= left && x <= right && y >= top && y <= bottom;

interface Step {
  readonly t: number;
  readonly point: number;
}

// Where the end of one curve lies on another, that one is cut there. So where two are the same for a while, both are cut
// where that begins and ends, and the later one takes the steps of the earlier one.
function polylines(curves: readonly OutlineCurve[], points: Points): Piece[] {
  const ends = curves.map(({ segment }): [number, number] => [points.at(segment[0]!), points.at(segment.at(-1)!)]), bent = curves.flatMap(({ segment }, i) => (isLine(segment) ? [] : [i]));
  const boxes = curves.map(({ segment }) => boxOf(segment, points.onCurve)), corners = [...new Set(ends.flat())].sort((a, b) => points.exact[a]![0] - points.exact[b]![0]);
  const steps: Step[][] = curves.map((_, i) => [{ t: 0, point: ends[i]![0] }, { t: 1, point: ends[i]![1] }]);
  for (const i of bent) {
    const { segment } = curves[i]!, box = boxes[i]!, cuts: Step[] = [];
    for (let k = firstFrom(corners, (corner) => points.exact[corner]![0] >= box.left); k < corners.length && points.exact[corners[k]!]![0] <= box.right; k++) {
      const point = corners[k]!, place = points.exact[point]!;
      if (point === ends[i]![0] || point === ends[i]![1] || !isIn(box, place)) continue;
      const { t, away } = nearest(segment, place);
      if (away <= points.onCurve && t > 0 && t < 1) cuts.push({ t, point });
    }
    cuts.sort((a, b) => a.t - b.t);
    const all = [steps[i]![0]!, ...cuts, steps[i]![1]!], earlier = bent.filter((j) => j < i && overlap(boxes[j]!, box));
    steps[i] = [all[0]!, ...all.slice(1).flatMap((to, k) => [...between(i, all[k]!, to, earlier, curves, steps, points), to])];
  }
  return curves.flatMap(({ outline }, curve) => steps[curve]!.slice(1).flatMap((to, k): Piece[] => {
    const from = steps[curve]![k]!;
    return from.point === to.point ? [] : [{ curve, outline, from: from.t, to: to.t, a: from.point, b: to.point, isNew: true }];
  }));
}

const overlap = (a: Box, b: Box): boolean => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;

function firstFrom<T>(all: readonly T[], isPast: (one: T) => boolean): number {
  let low = 0, high = all.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (isPast(all[middle]!)) high = middle;
    else low = middle + 1;
  }
  return low;
}

// The steps between two places on a curve: those of an earlier one that goes the same way between them, or else its own.
function between(own: number, from: Step, to: Step, earlier: readonly number[], curves: readonly OutlineCurve[], steps: readonly (readonly Step[])[], points: Points): Step[] {
  const part = stretch(curves[own]!.segment, from.t, to.t), samples = [0.25, 0.5, 0.75].map((share) => pointAt(part, share)), at = (share: number): number => from.t + (to.t - from.t) * share;
  for (const other of earlier) {
    const there = steps[other]!, start = there.findIndex(({ point }) => point === from.point), end = there.findIndex(({ point }) => point === to.point);
    if (start < 0 || end < 0 || start === end || samples.some((sample) => nearest(curves[other]!.segment, sample).away > points.onCurve)) continue;
    // It may go through both and be elsewhere in between, in a loop that comes back.
    const taken = start < end ? there.slice(start + 1, end) : there.slice(end + 1, start).reverse(), places = taken.map(({ point }) => nearest(part, points.exact[point]!));
    if (places.every(({ t, away }, i) => away <= points.onCurve && (!i || t >= places[i - 1]!.t))) return taken.map(({ point }, i) => ({ t: at(places[i]!.t), point }));
  }
  const places = flattenSegment(part, points.step).slice(0, -1);
  return places.map((place, i) => ({ t: at((i + 1) / (places.length + 1)), point: points.at(place) }));
}

// ---- cutting ----

interface Cut {
  readonly point: number;
  readonly share: number;                  // where on the edge
}

function divided(piece: Piece, cuts: Cut[]): Piece[] {
  const { a, b, from, to } = piece, stops = [{ point: a, share: 0 }, ...cuts.sort((one, other) => one.share - other.share), { point: b, share: 1 }];
  return stops.slice(1).flatMap((stop, i): Piece[] => {
    const start = stops[i]!;
    return start.point === stop.point ? [] : [{ ...piece, a: start.point, b: stop.point, from: from + (to - from) * start.share, to: from + (to - from) * stop.share, isNew: true }];
  });
}

// Which edges have to be cut and where, because another crosses them or ends on them.
function cutsOf(pieces: readonly Piece[], curves: readonly OutlineCurve[], points: Points, spent: { pairs: number }): Map<number, Cut[]> {
  const { x, y, near, step } = points, cuts = new Map<number, Cut[]>();
  const cut = (piece: number, point: number, share: number): void => {
    const known = cuts.get(piece);
    if (!known) cuts.set(piece, [{ point, share }]);
    else if (!known.some((one) => one.point === point)) known.push({ point, share });
  };
  // Whether an edge goes through a point that is not one of its ends.
  const passes = (piece: number, point: number): boolean => {
    const { a, b } = pieces[piece]!;
    if (point === a || point === b) return false;
    const dx = x[b]! - x[a]!, dy = y[b]! - y[a]!, px = x[point]! - x[a]!, py = y[point]! - y[a]!, length = dx * dx + dy * dy, along = px * dx + py * dy;
    if (along <= 0 || along >= length || Math.abs(px * dy - py * dx) > near * Math.sqrt(length)) return false;
    cut(piece, point, along / length);
    return true;
  };
  const cross = (i: number, j: number): void => {
    const p = pieces[i]!, q = pieces[j]!;
    if ((p.a === q.a && p.b === q.b) || (p.a === q.b && p.b === q.a)) return;
    const through = [passes(i, q.a), passes(i, q.b), passes(j, p.a), passes(j, p.b)];
    if (through.includes(true) || p.a === q.a || p.a === q.b || p.b === q.a || p.b === q.b) return;
    const side = (one: Piece, point: number): number => (x[one.b]! - x[one.a]!) * (y[point]! - y[one.a]!) - (y[one.b]! - y[one.a]!) * (x[point]! - x[one.a]!);
    const a = side(q, p.a), b = side(q, p.b), c = side(p, q.a), d = side(p, q.b);
    if (a === 0 || b === 0 || c === 0 || d === 0 || a > 0 === b > 0 || c > 0 === d > 0) return;
    const onP = a / (a - b), onQ = c / (c - d), from = points.exact[p.a]!, to = points.exact[p.b]!;
    const guess: Point = [from[0] + (to[0] - from[0]) * onP, from[1] + (to[1] - from[1]) * onP];
    const exact = crossing(curves[p.curve]!.segment, p.from + (p.to - p.from) * onP, curves[q.curve]!.segment, q.from + (q.to - q.from) * onQ, 5 * step);
    const point = points.at(exact && distance(exact, guess) < 2 * step ? exact : guess);
    if (point !== p.a && point !== p.b) cut(i, point, onP);
    if (point !== q.a && point !== q.b) cut(j, point, onQ);
  };
  // From left to right, each with those that have begun and not ended.
  const left = pieces.map(({ a, b }) => Math.min(x[a]!, x[b]!) - near), right = pieces.map(({ a, b }) => Math.max(x[a]!, x[b]!));
  const top = pieces.map(({ a, b }) => Math.min(y[a]!, y[b]!) - near), bottom = pieces.map(({ a, b }) => Math.max(y[a]!, y[b]!));
  const open: number[] = [];
  for (const i of pieces.map((_, index) => index).sort((a, b) => left[a]! - left[b]!)) {
    let kept = 0;
    for (const j of open) {
      if (right[j]! < left[i]!) continue;
      open[kept++] = j;
      if (top[i]! <= bottom[j]! && top[j]! <= bottom[i]! && (pieces[i]!.isNew || pieces[j]!.isNew)) cross(i, j);
    }
    open.length = kept;
    if ((spent.pairs += kept) > MOST_PAIRS) throw new TooMuch();
    open.push(i);
  }
  return cuts;
}

// ---- edges ----

interface Joined {
  readonly from: number;
  readonly to: number;
  readonly stretches: Stretch[];
  readonly times: Map<number, number>;     // how often outlines go along here, less how often they go back
}

// Edges between the same points are one. Where an outline goes there and back again nothing is left of its `times`.
function joined(pieces: readonly Piece[]): Joined[] {
  const edges = new Map<number, Joined>();
  for (const { a, b, curve, from, to, outline } of pieces) {
    const forwards = a < b, key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
    let edge = edges.get(key);
    if (!edge) edges.set(key, edge = { from: Math.min(a, b), to: Math.max(a, b), stretches: [], times: new Map() });
    const times = (edge.times.get(outline) ?? 0) + (forwards ? 1 : -1);
    if (times) edge.times.set(outline, times);
    else edge.times.delete(outline);
    edge.stretches.push(forwards ? { curve, from, to } : { curve, from: to, to: from });
  }
  return [...edges.values()];
}

const COUNTS: Readonly<Record<Outline['rule'], (times: number) => boolean>> = {
  nonzero: (times) => times !== 0, evenodd: (times) => (times & 1) === 1, backwards: (times) => times > 0,
};

// The areas that a place is in, while it is found out what goes around it.
class Around {
  readonly inside = new Set<number>();
  readonly #outlines: readonly Outline[];
  readonly #times = new Map<number, number>();
  readonly #within = new Map<number, number>(); // for each area, how many of its outlines go around the place

  constructor(outlines: readonly Outline[]) {
    this.#outlines = outlines;
  }

  add({ times }: Joined, sign: 1 | -1): void {
    for (const [outline, more] of times) {
      const old = this.#times.get(outline) ?? 0, now = old + sign * more;
      this.#times.set(outline, now);
      const { area, rule } = this.#outlines[outline]!;
      const is = COUNTS[rule](now);
      if (COUNTS[rule](old) === is) continue;
      const within = (this.#within.get(area) ?? 0) + (is ? 1 : -1);
      this.#within.set(area, within);
      if (within) this.inside.add(area);
      else this.inside.delete(area);
    }
  }
}

// Looks from the middle of an edge to the left and counts what is crossed. Edges are found by the rows they are in. Those
// that follow it without any others going off between them have the same on either side.
function surrounded<T>(edges: readonly Joined[], { x, y }: Points, outlines: readonly Outline[], read: (inside: ReadonlySet<number>) => T): Edge<T>[] {
  if (!edges.length) return [];
  let top = Infinity, bottom = -Infinity;
  for (const { from, to } of edges) [top, bottom] = [Math.min(top, y[from]!, y[to]!), Math.max(bottom, y[from]!, y[to]!)];
  const count = Math.min(4096, edges.length), height = (bottom - top + 1) / count, rowOf = (at: number): number => Math.floor((at - top) / height);
  const rows: number[][] = Array.from({ length: count }, () => []), meeting = new Map<number, number[]>();
  for (const [i, { from, to }] of edges.entries()) {
    for (let row = rowOf(Math.min(y[from]!, y[to]!)); row <= rowOf(Math.max(y[from]!, y[to]!)); row++) rows[row]!.push(i);
    for (const point of [from, to]) {
      const others = meeting.get(point);
      if (others) others.push(i);
      else meeting.set(point, [i]);
    }
  }
  const sides = (own: Joined): readonly [left: T, right: T] => {
    const { from, to } = own, atX = (x[from]! + x[to]!) / 2, atY = (y[from]! + y[to]!) / 2, around = new Around(outlines);
    for (const i of rows[rowOf(atY)]!) {
      const edge = edges[i]!, ay = y[edge.from]!, by = y[edge.to]!;
      if (edge === own || ay > atY === by > atY) continue;
      const ax = x[edge.from]!, aside = (atX - ax) * (by - ay) - (atY - ay) * (x[edge.to]! - ax);
      if (aside > 0 === by > ay) around.add(edge, by > ay ? 1 : -1);
    }
    // What was counted is so just left of the middle, or just below it for a level edge.
    const dx = x[to]! - x[from]!, dy = y[to]! - y[from]!, isLeft = dy < 0 || (dy === 0 && dx < 0), one = read(around.inside);
    around.add(own, isLeft ? -1 : 1);
    const other = read(around.inside);
    return isLeft ? [one, other] : [other, one];
  };
  const found: (readonly [left: T, right: T] | undefined)[] = edges.map(() => undefined);
  for (const [i, edge] of edges.entries()) {
    if (found[i]) continue;
    const [left, right] = found[i] = sides(edge);
    for (const start of [edge.to, edge.from]) {
      let point = start, last = i;
      for (let both = meeting.get(point)!; both.length === 2; both = meeting.get(point)!) {
        const next = both[0] === last ? both[1]! : both[0]!, { from, to } = edges[next]!;
        if (found[next]) break;
        // In the direction of the first edge from its end on, and against it from its start.
        found[next] = (from === point) === (start === edge.to) ? [left, right] : [right, left];
        [point, last] = [from === point ? to : from, next];
      }
    }
  }
  return edges.map(({ from, to, stretches }, i) => ({ from, to, stretches, left: found[i]![0], right: found[i]![1] }));
}
