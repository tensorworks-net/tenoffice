// Motion paths: 'M 0 0 L 0.25 0 E', in fractions of the slide. Capital letters lead to a place, small ones away from the
// last. Coordinates may be formulas in parentheses.
import { flatten, type Point, type Polyline } from '../../core/drawing/geometry/path.ts';
import { entryOf } from '../../core/entries.ts';
import type { PathCommand } from '../../core/paint/scene.ts';
import { parseFormula, type Names } from './formula.ts';

const POINTS: Readonly<Record<string, number>> = { M: 1, L: 1, C: 3, Z: 0, E: 0 };

// A path that has too many or too few points is none: the shape stays where it is.
export function parseMotion(text: string, names: Names = () => 0): PathCommand[] {
  const tokens = text.match(/[a-z]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [], path: PathCommand[] = [];
  let at: Point = [0, 0], start: Point = [0, 0], letter = '';
  for (let i = 0; i < tokens.length;) {
    if (/^[a-z]$/i.test(tokens[i]!)) letter = tokens[i++]!;
    const kind = letter.toUpperCase(), count = entryOf(POINTS, kind);
    if (count === undefined) return [];
    if (kind === 'E') break;
    if (kind === 'Z') { path.push(['Z']); at = start; letter = ''; continue; }
    const points: Point[] = [], from = letter === kind ? [0, 0] : at;
    for (let point = 0; point < count; point++, i += 2) {
      const [x, y] = [tokens[i], tokens[i + 1]].map((token) => (token === undefined || /^[a-z]$/i.test(token) ? NaN : token.startsWith('(') ? parseFormula(token)?.(names) ?? NaN : Number(token)));
      if (Number.isNaN(x!) || Number.isNaN(y!)) return [];
      points.push([from[0]! + x!, from[1]! + y!]);
    }
    at = points.at(-1)!;
    if (kind === 'M') start = at;
    path.push((kind === 'C' ? ['C', ...points.flat()] : [kind, ...at]) as unknown as PathCommand);
  }
  return path;
}

const lines = new Map<string, { readonly line: Polyline; readonly lengths: readonly number[] }[]>();

// Where on the path something is that has gone this share of it. It goes at an even speed; jumps take no time.
export function alongMotion(text: string, share: number): Point {
  if (share > 1) {                         // past its end, as far as it was before it
    const [x, y] = alongMotion(text, 1), before = alongMotion(text, 2 - share);
    return [2 * x - before[0], 2 * y - before[1]];
  }
  let pieces = lines.get(text);
  if (!pieces) {
    pieces = flatten(parseMotion(text), 0.0005).map((line) => {
      const points = line.closed ? [...line.points, line.points[0]!] : line.points;
      const lengths = [0];
      for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
      return { line: { points, closed: false }, lengths };
    });
    if (lines.size > 200) lines.clear();
    lines.set(text, pieces);
  }
  let left = Math.min(1, Math.max(0, share)) * pieces.reduce((sum, { lengths }) => sum + lengths.at(-1)!, 0);
  for (const { line: { points }, lengths } of pieces) {
    const length = lengths.at(-1)!;
    if (left > length && pieces.at(-1)!.lengths !== lengths) { left -= length; continue; }
    const i = Math.max(1, lengths.findIndex((reached) => reached >= left - 1e-12)), step = lengths[i]! - lengths[i - 1]!;
    const t = step ? Math.min(1, (left - lengths[i - 1]!) / step) : 1, a = points[i - 1]!, b = points[i] ?? a;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  return [0, 0];
}
