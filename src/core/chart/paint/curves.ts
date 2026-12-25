// Paths through points: straight or smooth, whole or in pieces.
import type { Point } from '../../drawing/geometry/path.ts';
import type { PathCommand, PathData } from '../../paint/scene.ts';

export interface Knot {
  readonly at: Point;
  readonly joined: boolean;                // to the one before
}

// The part of a line that leads to a knot, or undefined where none does.
export function pieces(knots: readonly Knot[], smooth: boolean): (PathCommand | undefined)[] {
  return knots.map(({ at, joined }, i): PathCommand | undefined => {
    if (!i || !joined) return undefined;
    if (!smooth) return ['L', ...at];
    const from = knots[i - 1]!.at, before = knots[i - 1]!.joined && i > 1 ? knots[i - 2]!.at : from, after = knots[i + 1]?.joined ? knots[i + 1]!.at : at;
    // Each end leaves in the direction its neighbors lie in, a sixth of the way between them but at most half of this piece.
    const length = Math.hypot(at[0] - from[0], at[1] - from[1]);
    const handle = (a: Point, b: Point): Point => {
      const dx = b[0] - a[0], dy = b[1] - a[1], by = Math.min(1 / 6, length / 2 / (Math.hypot(dx, dy) || 1));
      return [dx * by, dy * by];
    };
    const [ax, ay] = handle(before, at), [bx, by] = handle(from, after);
    return ['C', from[0] + ax, from[1] + ay, at[0] - bx, at[1] - by, ...at];
  });
}

export function curve(knots: readonly Knot[], smooth: boolean): PathData {
  return pieces(knots, smooth).map((piece, i): PathCommand => piece ?? ['M', ...knots[i]!.at]).filter((command, i, all) => command[0] !== 'M' || (all[i + 1] && all[i + 1]![0] !== 'M'));
}
