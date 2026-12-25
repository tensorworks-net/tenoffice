// Clipping in metafiles: areas that are put together from others. A scene knows one way to do that, a group within a
// group, which is the intersection. So a clip is a list of paths to stay inside of all, and the rest is made from that.
import { transformPoint, rectPath, type Matrix, type PathCommand, type PathData, type Rect } from '../paint/scene.ts';

export interface ClipPath {
  readonly path: PathData;
  readonly rule: 'nonzero' | 'evenodd';
}
export type Clip = readonly ClipPath[];

export const EVERYTHING: Clip = [];
export const NOTHING: Clip = [{ path: [], rule: 'nonzero' }];
export const isNothing = (clip: Clip): boolean => clip.some(({ path }) => path.length === 0);

const MOST_PATHS = 32;                     // deeper than anything sensible; more are left out
const FAR = 1e6;
const outside: PathData = rectPath({ x: -FAR, y: -FAR, width: 2 * FAR, height: 2 * FAR });

export function intersect(clip: Clip, added: ClipPath): Clip {
  if (isNothing(clip) || !added.path.length) return NOTHING;
  const rect = asRect(added.path), last = clip.at(-1), lastRect = last && asRect(last.path);
  if (rect && lastRect) { // so that a clip narrowed again and again stays one path
    const x = Math.max(rect.x, lastRect.x), y = Math.max(rect.y, lastRect.y);
    const width = Math.min(rect.x + rect.width, lastRect.x + lastRect.width) - x, height = Math.min(rect.y + rect.height, lastRect.y + lastRect.height) - y;
    return width > 0 && height > 0 ? [...clip.slice(0, -1), { path: rectPath({ x, y, width, height }), rule: 'nonzero' }] : NOTHING;
  }
  return clip.length < MOST_PATHS ? [...clip, added] : clip;
}

export const intersectAll = (clip: Clip, other: Clip): Clip => (clip.length ? other.reduce(intersect, clip) : other);

// Word cuts letters out of a clip in some hundred rectangles, row by row. Those that do not overlap become holes in one path.
export function exclude(clip: Clip, taken: ClipPath): Clip {
  if (!taken.path.length) return clip;
  const rect = asRect(taken.path), last = clip.at(-1), holes = rect && last && holesIn(last.path);
  if (!holes || holes.length >= MOST_HOLES || holes.some((hole) => overlap(hole, rect))) return intersect(clip, complement(taken));
  return [...clip.slice(0, -1), { path: [...last.path, ...taken.path], rule: 'evenodd' }];
}
const MOST_HOLES = 500;

// The rectangles that are left out of everything in such a path, and nothing for any other.
function holesIn(path: PathData): Rect[] | undefined {
  if (path.length % 5 || outside.some((command, i) => path[i] !== command)) return undefined;
  const holes: Rect[] = [];
  for (let i = outside.length; i < path.length; i += 5) {
    const hole = asRect(path.slice(i, i + 5));
    if (!hole) return undefined;
    holes.push(hole);
  }
  return holes;
}

const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// (A ∩ B) ∪ C = (A ∪ C) ∩ (B ∪ C)
export function union(clip: Clip, added: ClipPath): Clip {
  if (isNothing(clip)) return [added];
  if (!added.path.length) return clip;
  return clip.map(({ path }) => ({ path: [...path, ...(clockwise(path) === clockwise(added.path) ? added.path : reversed(added.path))], rule: 'nonzero' }));
}

export function symmetricDifference(clip: Clip, added: ClipPath): Clip {
  if (isNothing(clip)) return [added];
  return clip.length ? clip.map(({ path }) => ({ path: [...path, ...added.path], rule: 'evenodd' })) : [complement(added)];
}

// What is in `added` and not in the clip. Exact for a clip of one path.
export function remainder(clip: Clip, added: ClipPath): Clip {
  if (isNothing(clip)) return [added];
  return clip.length ? intersect([added], complement(clip[0]!)) : NOTHING;
}

// All around it: the path in a very large rectangle, every second area counting.
const complement = ({ path }: ClipPath): ClipPath => ({ path: [...outside, ...path], rule: 'evenodd' });

export const transformClip = (clip: Clip, matrix: Matrix): Clip => clip.map(({ path, rule }) => ({ path: transformPath(path, matrix), rule }));

// ---- paths ----

// `push` with a hundred thousand arguments is more than the stack holds.
export function append(path: PathCommand[], more: readonly PathCommand[]): void {
  for (const command of more) path.push(command);
}

// Whether one rectangle is inside of another, but for a hair.
export function covers(outer: Rect, inner: Rect): boolean {
  const near = 0.01 * (outer.width + outer.height);
  return inner.x >= outer.x - near && inner.y >= outer.y - near && inner.x + inner.width <= outer.x + outer.width + near && inner.y + inner.height <= outer.y + outer.height + near;
}

export function transformPath(path: PathData, matrix: Matrix): PathCommand[] {
  const at = (x: number, y: number) => transformPoint(matrix, x, y);
  return path.map((command): PathCommand => {
    switch (command[0]) {
      case 'M': case 'L': return [command[0], ...at(command[1], command[2])];
      case 'C': return ['C', ...at(command[1], command[2]), ...at(command[3], command[4]), ...at(command[5], command[6])];
      case 'Q': return ['Q', ...at(command[1], command[2]), ...at(command[3], command[4])];
      case 'Z': return command;
    }
  });
}

export function asRect(path: PathData): Rect | undefined {
  if (path.length !== 5 || path[4]![0] !== 'Z') return undefined;
  const corners = path.slice(0, 4).flatMap((command) => (command.length === 3 ? [[command[1], command[2]] as const] : []));
  if (corners.length !== 4) return undefined;
  const [a, b, c, d] = corners as [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]];
  const across = a[1] === b[1] && b[0] === c[0] && c[1] === d[1] && d[0] === a[0];
  const down = a[0] === b[0] && b[1] === c[1] && c[0] === d[0] && d[1] === a[1];
  if (!across && !down) return undefined;
  return { x: Math.min(a[0], c[0]), y: Math.min(a[1], c[1]), width: Math.abs(a[0] - c[0]), height: Math.abs(a[1] - c[1]) };
}

type Point = readonly [number, number];
const endOf = (command: PathCommand): Point | undefined => (command.length === 1 ? undefined : (command.slice(-2) as unknown as Point));

function clockwise(path: PathData): boolean {
  const points = path.map(endOf).filter((point) => point !== undefined);
  return points.reduce((area, [x, y], i) => { const [nextX, nextY] = points[(i + 1) % points.length]!; return area + x * nextY - nextX * y; }, 0) >= 0;
}

function reversed(path: PathData): PathData {
  const result: PathCommand[] = [];
  for (let end = path.length; end > 0; ) {
    let start = end - 1;
    while (start > 0 && path[start]![0] !== 'M') start--;
    const figure = path.slice(start, end), closed = figure.at(-1)![0] === 'Z';
    const parts = closed ? figure.slice(0, -1) : figure;
    result.push(['M', ...endOf(parts.at(-1)!)!]);
    for (let i = parts.length - 1; i > 0; i--) {
      const command = parts[i]!, to = endOf(parts[i - 1]!)!;
      if (command[0] === 'C') result.push(['C', command[3], command[4], command[1], command[2], ...to]);
      else if (command[0] === 'Q') result.push(['Q', command[1], command[2], ...to]);
      else result.push(['L', ...to]);
    }
    if (closed) result.push(['Z']);
    end = start;
  }
  return result;
}
