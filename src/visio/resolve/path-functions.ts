// ShapeSheet path functions measure the Geometry rows in the shape's coordinate system.
// A segment number counts from one. A move between subpaths adds no distance.
import { distance, pointAt, type Point, type Segment } from '../../core/drawing/geometry/path.ts';
import { condition, evaluate } from '../formula/evaluate.ts';
import { parseFormula, type CallNode } from '../formula/parse.ts';
import { booleanOf, errorOf, numberOf, unknown, type Value } from '../formula/value.ts';
import { localPath } from './geometry.ts';
import type { Place, SheetView } from './sheets.ts';

interface Piece {
  readonly segment: Segment;              // one straight line or cubic
  readonly number: number;                // several cubics can belong to a single row
  readonly start: number;                 // distance from the start of the section
  readonly end: number;
  readonly samples?: Float64Array;        // cumulative lengths along a cubic
}

interface Path {
  readonly length: number;
  readonly pieces: readonly Piece[];
  readonly ends: readonly number[];       // index just past the last piece of each row
}

const STEPS = 16;

function tangent(segment: Segment, t: number): Point {
  const a = segment[0]!, b = segment[1]!, c = segment[2], d = segment[3];
  if (!c || !d) return [b[0] - a[0], b[1] - a[1]];
  const s = 1 - t, from = 3 * s * s, between = 6 * s * t, to = 3 * t * t;
  return [from * (b[0] - a[0]) + between * (c[0] - b[0]) + to * (d[0] - c[0]),
    from * (b[1] - a[1]) + between * (c[1] - b[1]) + to * (d[1] - c[1])];
}

// Integrate speed, rather than the lengths of chords that cut across the bends.
function lengthOf(segment: Segment, from: number, to: number): number {
  const speed = (t: number): number => Math.hypot(...tangent(segment, t));
  return (to - from) / 6 * (speed(from) + 4 * speed((from + to) / 2) + speed(to));
}

function measure(view: SheetView, section: string): Path {
  const { path, ends } = localPath(view, section), pieces: Piece[] = [], after: number[] = [];
  let at: Point = [0, 0], length = 0, cursor = 0;
  for (const [i, end] of ends.entries()) {
    for (; cursor < end; cursor++) {
      const command = path[cursor]!;
      if (command[0] === 'M') { at = [command[1], command[2]]; continue; }
      if (command[0] === 'Z') continue; // the final row already leads back to the start
      const start = length;
      if (command[0] === 'L') {
        const to: Point = [command[1], command[2]];
        length += distance(at, to);
        pieces.push({ segment: [at, to], number: i + 1, start, end: length });
        at = to;
      } else if (command[0] === 'C') {
        const to: Point = [command[5], command[6]], segment = [at, [command[1], command[2]], [command[3], command[4]], to] as const;
        const samples = new Float64Array(STEPS + 1);
        for (let j = 1; j <= STEPS; j++) samples[j] = samples[j - 1]! + lengthOf(segment, (j - 1) / STEPS, j / STEPS);
        length += samples[STEPS]!;
        pieces.push({ segment, number: i + 1, start, end: length, samples });
        at = to;
      }
    }
    after.push(pieces.length);
  }
  if (!Number.isFinite(length)) throw errorOf('#NUM!');
  return { length, pieces, ends: after };
}

// Callouts can use the same geometry for several controls and several calculations per control.
const paths = new WeakMap<SheetView, Map<string, Path | null>>();
function pathOf(node: CallNode, place: Place): Path {
  // A callout picks a different path for each style and each side. Resolve the branch,
  // keeping the selected reference intact and leaving unused sections untouched.
  let cell = node.arguments[0];
  while (cell?.kind === 'call' && cell.name === 'IF') {
    const [test, yes, no] = cell.arguments;
    if (!test) throw errorOf('#VALUE!');
    cell = condition(evaluate(test, place), place) ? yes : no;
  }
  if (cell?.kind === 'value' && typeof cell.value === 'string') cell = parseFormula(cell.value);
  if (cell?.kind !== 'cell' || !cell.section || !/^Geometry\d+$/.test(cell.section) || cell.cell.toLowerCase() !== 'path' || cell.row !== undefined) throw errorOf('#REF!');
  const view = cell.sheet ? place.sheet(cell.sheet) : place.view, section = cell.section;
  let all = paths.get(view);
  if (!all) paths.set(view, all = new Map());
  const known = all.get(section);
  if (known === null) throw unknown(); // a row that refers back to the path being measured
  if (known) return known;
  if (!view.sections().includes(section)) throw errorOf('#REF!');
  all.set(section, null);
  try {
    const path = measure(view, section);
    all.set(section, path);
    return path;
  } catch (error) {
    all.delete(section);
    throw error;
  }
}

function along(piece: Piece, t: number): number {
  const { samples, segment, start, end } = piece;
  if (!samples) return start + (end - start) * t;
  const i = Math.min(STEPS, Math.floor(t * STEPS));
  return start + samples[i]! + lengthOf(segment, i / STEPS, t);
}

function parameter(piece: Piece, at: number): number {
  const { samples, start, end } = piece;
  if (at <= start) return 0;
  if (at >= end) return 1;
  if (!samples) return (at - start) / (end - start);
  let i = 0;
  while (i + 1 < STEPS && samples[i + 1]! < at - start) i++;
  // Start with a linear estimate. Keep Newton's method between the two samples, including
  // at a cusp where the speed vanishes and we have to bisect instead.
  let lo = i / STEPS, hi = (i + 1) / STEPS;
  const span = samples[i + 1]! - samples[i]!;
  let t = span ? lo + (at - start - samples[i]!) / (STEPS * span) : lo;
  for (let j = 0; j < 22; j++) {
    const error = along(piece, t) - at;
    if (Math.abs(error) <= (end - start) * 1e-10) return t;
    if (error < 0) lo = t;
    else hi = t;
    const next = t - error / Math.hypot(...tangent(piece.segment, t));
    t = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  return t;
}

function nearest(path: Path, x: number, y: number): number {
  let best = Infinity, at = 0;
  for (const piece of path.pieces) {
    const { segment, samples } = piece;
    const tryAt = (t: number): void => {
      const [u, v] = pointAt(segment, t), distance = (x - u) ** 2 + (y - v) ** 2;
      if (distance < best) { best = distance; at = along(piece, t); }
    };
    if (!samples) {
      const [u, v] = segment[0]!, [dx, dy] = tangent(segment, 0), square = dx * dx + dy * dy;
      tryAt(square ? Math.max(0, Math.min(1, ((x - u) * dx + (y - v) * dy) / square)) : 0);
      continue;
    }
    // The cubic lies inside the box of its four control points. Skip it if no point in
    // that box can improve on the best distance so far.
    if (best < Infinity) {
      const a = segment[0]!, b = segment[1]!, c = segment[2]!, d = segment[3]!;
      const dx = Math.max(0, Math.min(a[0], b[0], c[0], d[0]) - x, x - Math.max(a[0], b[0], c[0], d[0]));
      const dy = Math.max(0, Math.min(a[1], b[1], c[1], d[1]) - y, y - Math.max(a[1], b[1], c[1], d[1]));
      if (dx * dx + dy * dy >= best) continue;
    }
    // At an interior minimum the line from the curve to the query point is normal to the tangent.
    const slope = (t: number): number => {
      const [u, v] = pointAt(segment, t), [dx, dy] = tangent(segment, t);
      return (u - x) * dx + (v - y) * dy;
    };
    tryAt(0);
    let previous = slope(0);
    for (let i = 1; i <= STEPS; i++) {
      let lo = (i - 1) / STEPS, hi = i / STEPS;
      const next = slope(hi);
      if (previous < 0 && next >= 0) {
        for (let step = 0; step < 22; step++) {
          const mid = (lo + hi) / 2;
          if (slope(mid) < 0) lo = mid;
          else hi = mid;
        }
        tryAt((lo + hi) / 2);
      }
      previous = next;
    }
    tryAt(1);
  }
  return path.length ? at / path.length : 0;
}

export function pathFunction(node: CallNode, place: Place): Value {
  const arg = (i: number, fallback?: number): number => {
    const expression = node.arguments[i];
    if (expression) return numberOf(evaluate(expression, place));
    if (fallback !== undefined) return fallback;
    throw errorOf('#VALUE!');
  };
  if (node.name === 'RECTSECT') {
    const width = arg(0), height = arg(1), x = arg(2), y = arg(3), option = node.arguments[4];
    if (!option) throw errorOf('#VALUE!');
    const vertical = booleanOf(evaluate(option, place));
    if (!x && !y) return 0;
    const across = Math.abs(x * height), up = Math.abs(y * width);
    return across > up || (across === up && !vertical) ? (x > 0 ? 1 : 3) : (y > 0 ? 2 : 4);
  }
  const path = pathOf(node, place), { pieces, ends } = path;
  if (node.name === 'NEARESTPOINTONPATH') return nearest(path, arg(1), arg(2));
  const selected = node.name === 'PATHLENGTH' ? 1 : node.name === 'ANGLEALONGPATH' ? 2 : node.name === 'POINTALONGPATH' ? 3 : undefined;
  let lo = 0, hi = pieces.length;
  if (selected !== undefined && node.arguments[selected]) {
    const number = arg(selected);
    if (!Number.isInteger(number) || number < 1 || number > ends.length) throw errorOf('#REF!');
    lo = ends[number - 2] ?? 0;
    hi = ends[number - 1]!;
  }
  const start = pieces[lo]?.start ?? 0, length = lo < hi ? pieces[hi - 1]!.end - start : 0;
  if (node.name === 'PATHLENGTH') return length;
  if (lo >= hi) throw errorOf('#REF!');
  const travel = arg(1);
  if (travel < 0 || travel > 1) throw errorOf('#NUM!');
  const at = start + travel * length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (pieces[mid - 1]!.end >= at) hi = mid;
    else lo = mid;
  }
  const piece = pieces[lo]!;
  if (node.name === 'PATHSEGMENT') return piece.number;
  const t = parameter(piece, at), [x, y] = pointAt(piece.segment, t);
  let [dx, dy] = tangent(piece.segment, t);
  if (!dx && !dy) [dx, dy] = tangent(piece.segment, t < 0.5 ? t + 1e-7 : t - 1e-7);
  if (node.name === 'ANGLEALONGPATH') return Math.atan2(dy, dx);
  const offset = arg(2, 0) / (Math.hypot(dx, dy) || 1);
  return { x: x - offset * dy, y: y + offset * dx };
}
