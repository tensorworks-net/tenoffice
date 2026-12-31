// How lines are drawn: their patterns, and the forty-five things that may stand at their ends.
import { distance, pathOf, pointAt, segmentSteps, splitSegment, subpaths, type Point, type Subpath } from '../../core/drawing/geometry/path.ts';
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

const TRIANGLE = 'M0 0L1.8 -1L1.8 1Z', LONG = 'M0 0L2.5 -1L2.5 1Z', SHORT = 'M0 0L0.8 -1L0.8 1Z', NOTCHED = 'M0 0L2 -1L1.5 0L2 1Z', FULL = 'M0 0L1.8 -1Q2.3 0 1.8 1Z', CURVED = 'M0 0Q1.3 -0.2 2 -1L1.4 0L2 1Q1.3 0.2 0 0Z';
const OPEN = '-M1.8 -1L0 0L1.8 1', FOOT = '-M0 -1L1.8 0L0 1', bar = (x: number): string => `-M${x} -1L${x} 1`;
const end = (back: number, ...parts: string[]): End => ({ parts, back });

const ENDS: readonly (End | undefined)[] = [
  undefined,
  end(0, '-M1 -1L0 0L1 1'), end(0.7, `*${SHORT}`), end(0, OPEN), end(1.7, `*${TRIANGLE}`), end(1.5, `*${NOTCHED}`), end(1.9, `*${FULL}`), end(0, '-M2 -1Q1.3 -0.15 0 0Q1.3 0.15 2 1'), end(1.4, `*${CURVED}`), end(0, '-M-1 1L1 -1'),
  end(0, '*O0 0 0.8'), end(0, '*M-0.8 -0.8L0.8 -0.8L0.8 0.8L-0.8 0.8Z'), end(0, '-M2.5 -1L0 0L2.5 1'), end(2.4, `*${LONG}`), end(2.5, `o${LONG}`), end(0.8, `o${SHORT}`), end(1.8, `o${TRIANGLE}`), end(1.5, `o${NOTCHED}`), end(2.05, `o${FULL}`), end(1.4, `o${CURVED}`),
  end(1.6, 'oO0.8 0 0.8'), end(1.6, 'oM0 -0.8L1.6 -0.8L1.6 0.8L0 0.8Z'), end(4, 'oM0 0L2 -1L4 0L2 1Z'), end(0, '-M0.8 -1L2.4 1'), end(0, bar(1)), end(0, bar(1), bar(1.8)), end(0, bar(1), bar(1.8), bar(2.6)),
  end(0, FOOT), end(0, FOOT, bar(2.4)), end(3.4, FOOT, '-M0 0L1.8 0', 'oO2.6 0 0.8'), end(2.6, '-M0 0L1 0', bar(0.6), 'oO1.8 0 0.8'),
  end(1.6, 'oO0.8 0 0.8', bar(2.4)), end(1.6, 'oO0.8 0 0.8', bar(2.4), bar(3.2)), end(1.6, 'oO0.8 0 0.8', bar(2.4), bar(3.2), bar(4)), end(5.6, 'oO0.8 0 0.8', 'oM1.6 0L3.6 -1L5.6 0L3.6 1Z'),
  end(0.8, '*O0.8 0 0.8', bar(2.4)), end(0.8, '*O0.8 0 0.8', bar(2.4), bar(3.2)), end(0.8, '*O0.8 0 0.8', bar(2.4), bar(3.2), bar(4)), end(5.6, '*O0.8 0 0.8', 'oM1.6 0L3.6 -1L5.6 0L3.6 1Z'),
  end(3.5, `*${TRIANGLE}`, '*M1.8 0L3.6 -1L3.6 1Z'), end(3.6, `o${TRIANGLE}`, 'oM1.8 0L3.6 -1L3.6 1Z'), end(1.2, 'oO0.6 0 0.6'), end(0.6, '*O0.6 0 0.6'),
  end(0, OPEN, '-M3.2 -1L1.4 0L3.2 1'), end(0, OPEN, bar(2.2)), end(0, OPEN, '-M3.2 -1L1.4 0L3.2 1', bar(3.6)),
];

const SIZES = [0.6, 0.8, 1, 1.3, 1.7, 2.6, 3.7];
export const endScale = (size: number): number => SIZES[size] ?? 1;
const halfHeight = (size: number, width: number): number => endScale(size) * (1.5 + 1.5 * width);

const QUARTER = 0.5523;
function read(text: string): PathCommand[] {
  return (text.match(/[A-Z][^A-Z]*/g) ?? []).flatMap((piece): PathCommand[] => {
    const [a = 0, b = 0, c = 0, d = 0] = piece.slice(1).trim().split(/\s+/).map(Number);
    switch (piece[0]) {
      case 'M': return [['M', a, b]];
      case 'L': return [['L', a, b]];
      case 'Q': return [['Q', a, b, c, d]];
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

// From the tip, walk only as far as the back of the arrow. The fractional segment
// number is the Bézier parameter, so what remains of a curve stays a curve.
function nearEnd({ segments }: Subpath, last: boolean, cut: number, reach: number): { tip: Point; along: Point; at: number } | undefined {
  const n = segments.length, tip = last ? segments[n - 1]!.at(-1)! : segments[0]![0]!;
  let prior = tip, along: Point | undefined, left = cut, at = last ? n : 0;
  for (let j = 0; j < n; j++) {
    const index = last ? n - j - 1 : j, segment = segments[index]!;
    // The ordinary flattening tolerance is fine for direction. For the cut, sample
    // more closely at the tip, where a small parameter change can move it visibly.
    const detail = left > 0 && segment.length > 2 ? 8 : 1, steps = segmentSteps(segment) * detail;
    for (let i = 1; i <= steps; i++) {
      const point = pointAt(segment, (last ? steps - i : i) / steps);
      if (left > 0) {
        const length = distance(prior, point);
        if (length >= left) {
          const t = (i - 1 + left / length) / steps;
          at = index + (last ? 1 - t : t);
        }
        left -= length;
      }
      prior = point;
      if (i % detail) continue;
      const away = distance(tip, point);
      if (away > 1e-6) {
        along = point;
        if (left <= 0 && away >= reach) return { tip, along, at };
      }
    }
  }
  if (left > 0) at = last ? 0 : n;
  return along && { tip, along, at };
}

export interface CustomEnd {
  readonly back: number;
  draw(tip: Point, dx: number, dy: number): Item;
}

function drawEnd(piece: Subpath, last: boolean, kind: number, size: number, stroke: Stroke, custom: CustomEnd | undefined, items: Item[]): number {
  const shape = ENDS[kind], edge = last ? piece.segments.length : 0;
  if (!shape && !custom) return edge;
  const half = halfHeight(size, stroke.width), cut = custom?.back ?? (shape?.back ?? 0) * half;
  const side = nearEnd(piece, last, cut, custom ? cut : Math.max(cut, half));
  if (!side) return last ? 0 : piece.segments.length;
  const { tip, along, at } = side, [x, y] = tip, length = distance(tip, along), cos = (along[0] - x) / length, sin = (along[1] - y) / length;
  if (custom) items.push(custom.draw(tip, -cos, -sin));
  else if (shape) {
    const matrix: Matrix = [cos * half, sin * half, -sin * half, cos * half, x, y];
    for (const part of shape.parts) {
      let template = templates.get(part);
      if (!template) templates.set(part, template = read(part.slice(1)));
      const path = transformPath(template, matrix);
      if (part[0] === '*') items.push({ type: 'path', path, fill: stroke.paint });
      else {
        const { dash: _, ...outline } = stroke;
        items.push({ type: 'path', path, stroke: { ...outline, cap: 'round', join: 'round' }, ...(part[0] === 'o' && { fill: WHITE }) });
      }
    }
  }
  return at;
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

// A line with what stands at its ends. Those that are closed have none.
export function lineWithEnds(path: PathData, stroke: Stroke, { begin, beginSize, end: last, endSize, customBegin, customEnd }: Ends): Item[] {
  if (!ENDS[begin] && !ENDS[last] && !customBegin && !customEnd) return [{ type: 'path', path, stroke }];
  const pieces = subpaths(path);
  if (!pieces.length || pieces.every(({ closed }) => closed)) return [{ type: 'path', path, stroke }];
  const items: Item[] = [], left: PathCommand[] = [];
  for (const piece of pieces) {
    if (piece.closed) { for (const command of pathOf(piece)) left.push(command); continue; }
    const from = drawEnd(piece, false, begin, beginSize, stroke, customBegin, items);
    const to = drawEnd(piece, true, last, endSize, stroke, customEnd, items);
    if (from < to) for (const command of between(piece, from, to)) left.push(command);
  }
  return [...(left.length ? [{ type: 'path', path: left, stroke } as const] : []), ...items];
}

// How far from its end a line is covered, for whoever draws around it.
export const reachOfEnd = (kind: number, size: number, width: number): number => (ENDS[kind] ? halfHeight(size, width) : 0);
