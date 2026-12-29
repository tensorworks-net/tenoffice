// Lines and fills as if somebody had drawn them by hand: strokes that miss their ends by a little and bow on the way, done twice,
// and areas that are hatched with a pen. What comes out goes by a seed alone, in the shape's own system: the same shape always
// looks the same, wherever it is dragged to, and it does not begin to tremble while it is made larger.
import { distance, flatten, pathOf, pointAt, subpaths, type Point, type Segment } from '../../core/drawing/geometry/path.ts';
import type { PathCommand, PathData } from '../../core/paint/scene.ts';

export const STEADY = 5;                   // what SketchAmount says for a roughness of 1

export interface Hand {
  readonly roughness: number;              // 0: a ruler. 1: a steady hand. 2: one in a hurry
  readonly seed: number;
  readonly unit: number;                   // points for a unit of the board, by which hands are as large
}

// ---- chance ----

// Numbers from 0 to 1 that look like chance and are always the same for a seed.
export function chance(seed: number): () => number {
  let state = Math.trunc(seed) | 0;
  return () => {
    state = (state + 0x9e3779b9) | 0;      // by the golden ratio, so that all numbers come once before one comes again
    let mixed = Math.imul(state ^ (state >>> 15), 0x2545f491);
    mixed = Math.imul(mixed ^ (mixed >>> 13), 0x5bd1e995);
    return ((mixed ^ (mixed >>> 16)) >>> 0) / 0x1_0000_0000;
  };
}

// The seed of what does not say one: something that goes by its name.
export function seedOf(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193);
  return (hash >>> 1) || 1;
}

// ---- strokes ----

const MISS = 2, BOW = 1 / 200, CLOSE = 12; // units a stroke may miss its end by; how far it bows, of its length; no more than one part in so many of its length
const LONG = 200, LONGER = 500, STEADIER = 0.4; // units: from where on a hand takes more care, and how much more

const hundredth = (value: number): number => Math.round(value * 100) / 100; // of a point: nobody sees less, and files are half as large

// One straight stroke. The dice are thrown as often for every stroke, so that a shape that is made larger keeps its own.
function straight(out: PathCommand[], [ax, ay]: Point, [bx, by]: Point, { roughness, unit }: Hand, dice: () => number, spread: number, isJoined: boolean, isFirst: boolean): void {
  const dx = bx - ax, dy = by - ay, long = Math.hypot(dx, dy), size = long / unit, care = size < LONG ? 1 : size > LONGER ? STEADIER : 1 - ((1 - STEADIER) * (size - LONG)) / (LONGER - LONG);
  const miss = Math.min(MISS * unit * roughness * care, long / CLOSE) * spread, off = (by: number): number => (dice() * 2 - 1) * by, nx = long ? -dy / long : 0, ny = long ? dx / long : 0;
  const bow = off(Math.min(long * BOW * MISS, 4 * unit) * roughness * care), middle = 0.25 + dice() * 0.25, later = middle + 0.2 + dice() * 0.15, ends = isJoined ? 0 : miss;
  const start: Point = [ax + off(ends), ay + off(ends)], first: Point = [ax + dx * middle + nx * bow + off(miss / 2), ay + dy * middle + ny * bow + off(miss / 2)], second: Point = [ax + dx * later + nx * bow + off(miss / 2), ay + dy * later + ny * bow + off(miss / 2)], end: Point = [bx + off(ends), by + off(ends)];
  if (!isJoined || isFirst) out.push(['M', hundredth(start[0]), hundredth(start[1])]);
  out.push(['C', hundredth(first[0]), hundredth(first[1]), hundredth(second[0]), hundredth(second[1]), hundredth(end[0]), hundredth(end[1])]);
}

const PARTS = 2;                           // of each curve of an outline, between which a hand strays

// Curves that lead into one another, in one go. One that is closed does not quite meet its beginning.
function bent(out: PathCommand[], run: readonly Segment[], { roughness, unit }: Hand, dice: () => number, spread: number, isRound: boolean, isJoined: boolean, isFirst: boolean): void {
  const points: Point[] = [run[0]![0]!, ...run.flatMap((segment) => Array.from({ length: PARTS }, (_, i) => pointAt(segment, (i + 1) / PARTS)))];
  let long = 0;
  for (let i = 1; i < points.length; i++) long += distance(points[i - 1]!, points[i]!);
  const miss = Math.min(0.75 * MISS * unit * roughness, long / points.length / 6) * spread, off = (): number => (dice() * 2 - 1) * miss;
  const strayed = points.map(([x, y], i): Point => { const right = off(), down = off(); return isJoined && (i === 0 || i === points.length - 1) ? [x, y] : [x + right, y + down]; });
  if (isRound) strayed.push([points[1]![0] + off(), points[1]![1] + off()]); // over its beginning
  if (!isJoined || isFirst) out.push(['M', hundredth(strayed[0]![0]), hundredth(strayed[0]![1])]);
  for (let i = 1; i < strayed.length; i++) {
    const before = strayed[i - 2] ?? strayed[i - 1]!, from = strayed[i - 1]!, to = strayed[i]!, after = strayed[i + 1] ?? to;
    out.push(['C', hundredth(from[0] + (to[0] - before[0]) / 6), hundredth(from[1] + (to[1] - before[1]) / 6), hundredth(to[0] - (after[0] - from[0]) / 6), hundredth(to[1] - (after[1] - from[1]) / 6), hundredth(to[0]), hundredth(to[1])]);
  }
}

const turns = (a: Segment, b: Segment): boolean => { // whether there is a corner between them
  const [px, py] = a.at(-2)!, [qx, qy] = a.at(-1)!, [rx, ry] = b[1]!, ux = qx - px, uy = qy - py, vx = rx - qx, vy = ry - qy;
  return ux * vx + uy * vy < 0.9 * Math.hypot(ux, uy) * Math.hypot(vx, vy);
};

const MANY_PIECES = 2000;                  // of an outline. One that has more is of small pieces, and drawn as it is

// An outline as strokes of a pen, which do not make a closed path any more. `times`: how often it is gone over.
export function strokes(path: PathData, hand: Hand, times = 2): PathData {
  if (!(hand.roughness > 0)) return path;
  const out: PathCommand[] = [], dice = chance(hand.seed), all = subpaths(path);
  if (all.reduce((sum, { segments }) => sum + segments.length, 0) > MANY_PIECES) return path;
  for (let time = 0; time < times; time++) {
    for (const { segments, closed } of all) {
      const isMixed = segments.some((one) => one.length > 2) && segments.some((one) => one.length === 2), spread = time ? 1 : 0.6; // round corners stay where they are, for all else would tear them off
      let isFirst = true;
      for (let from = 0; from < segments.length;) {
        const segment = segments[from]!;
        let to = from + 1;
        if (segment.length === 2) straight(out, segment[0]!, segment[1]!, hand, dice, spread, isMixed, isFirst);
        else {
          while (to < segments.length && segments[to]!.length > 2 && !turns(segments[to - 1]!, segments[to]!)) to++;
          const run = segments.slice(from, to);
          bent(out, run, hand, dice, spread, closed && run.length === segments.length && !turns(segments.at(-1)!, segments[0]!), isMixed, isFirst);
        }
        isFirst = false;
        from = to;
      }
    }
  }
  return out;
}

// ---- hatching ----

export interface Hatching {
  readonly gap: number;                    // in points
  readonly angle: number;                  // degrees, clockwise from the right
  readonly zigzag?: boolean;               // without lifting the pen
}
const MOST_LINES = 800, MOST_PIECES = 20_000; // for one shape

// Lines across what is inside of an outline, by the even-odd rule.
export function hatched(path: PathData, { gap: wanted, angle, zigzag = false }: Hatching, hand: Hand): PathData {
  const turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn), edges: (readonly [number, number, number, number])[] = [];
  let top = Infinity, bottom = -Infinity;
  for (const { points } of flatten(path, 0.25)) {
    const flat = points.map(([x, y]): Point => [x * cos + y * sin, y * cos - x * sin]);
    let [px, py] = flat.at(-1)!;
    for (const [x, y] of flat) {
      if (y !== py) edges.push(py < y ? [px, py, x, y] : [x, y, px, py]);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      [px, py] = [x, y];
    }
  }
  if (!(bottom > top) || !Number.isFinite(bottom - top)) return [];
  const gap = Math.max(wanted, 0.5, (bottom - top) / MOST_LINES), first = Math.floor(top / gap) + 1, rows = new Map<number, number[]>(); // they stand at multiples of the gap, so that they stay where they are when a side is moved
  let pieces = 0;
  for (const [ax, ay, bx, by] of edges) {
    for (let row = Math.max(first, Math.ceil(ay / gap)); row * gap < by; row++) {
      if (++pieces > MOST_PIECES) return [];
      const x = ax + ((bx - ax) * (row * gap - ay)) / (by - ay), list = rows.get(row);
      if (list) list.push(x); else rows.set(row, [x]);
    }
  }
  const out: PathCommand[] = [], dice = chance(hand.seed ^ 0x5bf03635), back = (x: number, y: number): Point => [x * cos - y * sin, x * sin + y * cos], times = hand.roughness > 0 && !zigzag && pieces < 400 ? 2 : 1;
  let last: Point | undefined;
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    const across = rows.get(row)!.sort((a, b) => a - b), y = row * gap;
    for (let i = 0; i + 1 < across.length; i += 2) {
      let from = back(across[i]!, y), to = back(across[i + 1]!, y);
      if (zigzag && row % 2) [from, to] = [to, from];
      if (zigzag && last && across.length === 2) stroke(out, last, from, hand, dice);
      for (let time = 0; time < times; time++) stroke(out, from, to, hand, dice);
      last = across.length === 2 ? to : undefined;
    }
  }
  return out;
}

// Shorter and plainer than those of outlines, for there are many of them.
function stroke(out: PathCommand[], [ax, ay]: Point, [bx, by]: Point, { roughness, unit }: Hand, dice: () => number): void {
  if (!(roughness > 0)) { out.push(['M', hundredth(ax), hundredth(ay)], ['L', hundredth(bx), hundredth(by)]); return; }
  const long = Math.hypot(bx - ax, by - ay), miss = Math.min(0.9 * unit * roughness, long / 8), off = (): number => (dice() * 2 - 1) * miss, part = 0.3 + dice() * 0.4;
  out.push(['M', hundredth(ax + off()), hundredth(ay + off())], ['Q', hundredth(ax + (bx - ax) * part + off()), hundredth(ay + (by - ay) * part + off()), hundredth(bx + off()), hundredth(by + off())]);
}

// The outlines of a path that lead back to where they began, or nearly.
export const loops = (path: PathData, near: number): PathData => subpaths(path).flatMap((piece) => {
  const start = piece.segments[0]![0]!, end = piece.segments.at(-1)!.at(-1)!;
  return piece.closed || (piece.segments.length > 1 && distance(start, end) <= near) ? pathOf({ ...piece, closed: true }) : [];
});
