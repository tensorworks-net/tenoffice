// The way that a hand went, or the points that it clicked, as an outline.
import { drawn, type Node } from '../../points.ts';
import type { Point } from '../../transform.ts';
import { distance } from '../grips.ts';

export function outlined(places: readonly Point[], closed: boolean, curved: boolean): ReturnType<typeof drawn> {
  const beside = (i: number): Point | undefined => places[i] ?? (closed ? places.at(i < 0 ? -1 : 0) : undefined);
  return drawn([{ path: 0, closed, nodes: places.map((at, i) => (curved ? smooth(at, beside(i - 1), beside(i + 1)) : { at })) }], closed);
}

// Without those that are nearer to the one before than `near`, or off the line between two others by less than `stray`, in points.
// Undefined: it has not moved.
export function needed(way: readonly Point[], near: number, stray: number): Point[] | undefined {
  const points: Point[] = [];
  for (const at of way) if (!points.length || distance(at, points.at(-1)!) >= near) points.push(at);
  if (points.length < 2) return undefined;
  const kept = new Set([0, points.length - 1]), parts: [number, number][] = [[0, points.length - 1]];
  for (let part = parts.pop(); part; part = parts.pop()) {
    const [from, to] = part, [ax, ay] = points[from]!, [bx, by] = points[to]!, long = Math.hypot(bx - ax, by - ay);
    let most = stray, at = -1;
    for (let i = from + 1; i < to; i++) {
      const [x, y] = points[i]!, away = long < near ? Math.hypot(x - ax, y - ay) : Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / long;
      if (away > most) [most, at] = [away, i];
    }
    if (at < 0) continue;
    kept.add(at);
    parts.push([from, at], [at, to]);
  }
  return points.filter((_, i) => kept.has(i));
}

// Through each in the direction from the one before to the one after.
function smooth(at: Point, before: Point | undefined, after: Point | undefined): Node {
  if (!before || !after) return { at };
  const along: Point = [after[0] - before[0], after[1] - before[1]], long = Math.hypot(...along) || 1;
  const beside = (other: Point, way: 1 | -1): Point => { const reach = (way * distance(at, other)) / 3 / long; return [at[0] + along[0] * reach, at[1] + along[1] * reach]; };
  return { at, in: beside(before, -1), out: beside(after, 1) };
}
