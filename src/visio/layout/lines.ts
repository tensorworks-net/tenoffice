// How lines are drawn: their patterns, and the forty-five things that may stand at their ends.
import { flatten, pathOf, subpaths, trimEnd, trimStart, type Subpath } from '../../core/drawing/geometry/path.ts';
import { solid, type Item, type Paint, type PathCommand, type PathData, type Stroke } from '../../core/paint/scene.ts';

// ---- patterns ----

// Dashes and gaps by the width of the line. From 9 on they are the same once more, closer together, and from 16 on wider apart.
const D = 6, L = 15;
const PATTERNS: readonly (readonly number[])[] = [[D], [1], [D, 1], [D, 1, 1], [D, D, 1], [L, D], [L, D, D]];

export function dashOf(pattern: number, width: number, cap: Stroke['cap']): readonly number[] | undefined {
  if (pattern < 2 || pattern > 23) return undefined;
  const [dash, gap] = pattern === 23 ? [1, 1] : pattern < 9 ? [1, 3] : pattern < 16 ? [0.5, 2] : [2, 6];
  const row = pattern === 23 ? [1] : PATTERNS[(pattern - 2) % 7]!, ends = cap === 'butt' ? 0 : 1; // a round end is not to fill the gap
  return row.flatMap((length) => [Math.max(0.01, (length === 1 ? 1 : length * dash) - ends) * width, (gap + ends) * width]);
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
const halfHeight = (size: number, width: number): number => (SIZES[size] ?? 1) * (1.5 + 1.5 * width);

const QUARTER = 0.5523;
function read(text: string, place: (x: number, y: number) => [number, number]): PathCommand[] {
  return (text.match(/[A-Z][^A-Z]*/g) ?? []).flatMap((piece): PathCommand[] => {
    const [a = 0, b = 0, c = 0, d = 0] = piece.slice(1).trim().split(/\s+/).map(Number);
    switch (piece[0]) {
      case 'M': return [['M', ...place(a, b)]];
      case 'L': return [['L', ...place(a, b)]];
      case 'Q': return [['Q', ...place(a, b), ...place(c, d)]];
      case 'O': {
        const spot = (x: number, y: number): [number, number] => place(a + x * c, b + y * c), arcs = [[1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0]] as const;
        return [['M', ...spot(1, 0)], ...arcs.map(([x, y, p, q]): PathCommand => ['C', ...spot(x + p * QUARTER, y + q * QUARTER), ...spot(p + x * QUARTER, q + y * QUARTER), ...spot(p, q)]), ['Z']];
      }
      default: return [['Z']];
    }
  });
}

const WHITE: Paint = solid([255, 255, 255, 1]);

// One end, at the start of a path, and what is left of the path.
function atStart(path: Subpath, kind: number, size: number, { dash: _, ...stroke }: Stroke): { readonly path: Subpath; readonly items: Item[] } {
  const shape = ENDS[kind], [points] = flatten(pathOf(path));
  if (!shape || !points || points.points.length < 2) return { path, items: [] };
  const half = halfHeight(size, stroke.width), long = Math.max(shape.back, 1) * half, [x, y] = points.points[0]!;
  // It looks to where the line is by then, so that it does not stand askew on one that bends
  let along = points.points.at(-1)!;
  for (const point of points.points) if (Math.hypot(point[0] - x, point[1] - y) >= long) { along = point; break; }
  const reach = Math.hypot(along[0] - x, along[1] - y) || 1, cos = (along[0] - x) / reach, sin = (along[1] - y) / reach, place = (p: number, q: number): [number, number] => [x + (p * cos - q * sin) * half, y + (p * sin + q * cos) * half];
  const items = shape.parts.map((part): Item => {
    const drawn = read(part.slice(1), place), how = part[0];
    return { type: 'path', path: drawn, ...(how === '*' ? { fill: stroke.paint } : { stroke: { ...stroke, cap: 'round', join: 'round' }, ...(how === 'o' && { fill: WHITE }) }) };
  });
  return { path: shape.back ? trimStart(path, shape.back * half) : path, items };
}

const turned = ({ segments, closed }: Subpath): Subpath => ({ segments: segments.map((segment) => segment.toReversed()).reverse(), closed });

export interface Ends { readonly begin: number; readonly beginSize: number; readonly end: number; readonly endSize: number }

// A line with what stands at its ends. Those that are closed have none.
export function lineWithEnds(path: PathData, stroke: Stroke, { begin, beginSize, end: last, endSize }: Ends): Item[] {
  if (!begin && !last) return [{ type: 'path', path, stroke }];
  const pieces = subpaths(path);
  if (!pieces.length || pieces.every(({ closed }) => closed)) return [{ type: 'path', path, stroke }];
  const items: Item[] = [], left: PathCommand[] = [];
  for (const piece of pieces) {
    if (piece.closed) { left.push(...pathOf(piece)); continue; }
    const start = atStart(piece, begin, beginSize, stroke), finish = atStart(turned(piece), last, endSize, stroke), length = flatten(pathOf(piece))[0]?.points ?? [];
    items.push(...start.items, ...finish.items);
    const total = length.reduce((sum, point, i) => (i ? sum + Math.hypot(point[0] - length[i - 1]![0], point[1] - length[i - 1]![1]) : 0), 0), cut = (kind: number, size: number): number => (ENDS[kind]?.back ?? 0) * halfHeight(size, stroke.width);
    if (cut(begin, beginSize) + cut(last, endSize) >= total) continue; // the ends are all there is to see
    left.push(...pathOf(trimEnd(start.path, cut(last, endSize))));
  }
  return [...(left.length ? [{ type: 'path', path: left, stroke } as const] : []), ...items];
}

// How far from its end a line is covered, for whoever draws around it.
export const reachOfEnd = (kind: number, size: number, width: number): number => (ENDS[kind] ? halfHeight(size, width) : 0);
