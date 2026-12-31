// Join walks back through the selection, continuing an open path at
// either end where another path ends. Interior crossings stay intact.
import { pathOf, reversed, subpaths, type Point, type Segment, type Subpath } from '../../core/drawing/geometry/path.ts';
import type { Contour } from './make.ts';

interface Piece extends Subpath { readonly lined: boolean; used?: boolean }
interface End { readonly piece: Piece; readonly backwards: boolean }

// Page transformations of the same connector endpoint can differ by a
// few floating point steps. Use the precision of geometry/path.ts.
const key = ([x, y]: Point): string => Math.round(x * 1e6) + ',' + Math.round(y * 1e6);
const start = (segments: readonly Segment[]): string => key(segments[0]![0]!);
const finish = (segments: readonly Segment[]): string => key(segments.at(-1)!.at(-1)!);

export function joined(paths: readonly Contour[]): Contour[] {
  const result: Contour[] = [], open: Piece[] = [], ends = new Map<string, End[]>();
  function add(at: string, end: End): void {
    const all = ends.get(at);
    if (all) all.push(end);
    else ends.set(at, [end]);
  }
  function available(at: string): End[] | undefined {
    const there = ends.get(at);
    while (there?.at(-1)?.piece.used) there.pop();
    return there;
  }
  for (const contour of paths) {
    if (contour.ellipse) { result.push({ ...contour, filled: true }); continue; }
    for (const part of subpaths(contour.path)) {
      if (part.closed) { result.push({ path: pathOf(part), lined: contour.lined, filled: true }); continue; }
      const piece = { ...part, lined: contour.lined };
      open.push(piece);
      add(start(part.segments), { piece, backwards: false });
      add(finish(part.segments), { piece, backwards: true });
    }
  }
  // Each piece is visited at most twice, even when the paths are in
  // arbitrary order or many of them meet at the same place.
  for (let i = open.length - 1; i >= 0; i--) {
    const first = open[i]!;
    if (first.used) continue;
    first.used = true;
    let segments = first.segments.slice(), lined = first.lined;
    for (let side = 0; side < 2; side++) {
      const from = start(segments);
      for (let to = finish(segments); from !== to; to = finish(segments)) {
        const next = available(to)?.pop();
        if (!next) break;
        const { piece, backwards } = next;
        piece.used = true;
        lined ||= piece.lined;
        for (const segment of (backwards ? reversed(piece) : piece).segments) segments.push(segment);
      }
      if (side === 0) {
        if (from === finish(segments) || !available(from)?.length) break;
        segments = segments.reverse().map((segment) => segment.toReversed());
      }
    }
    const closed = start(segments) === finish(segments);
    result.push({ path: pathOf({ segments, closed }), filled: closed, lined });
  }
  return result;
}
