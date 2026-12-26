// The points that a hand clicked as an outline, and where its way closes.
import { drawn, type Node } from '../../points.ts';
import type { Point } from '../../transform.ts';
import { distance } from '../grips.ts';

export function outlined(places: readonly Point[], closed: boolean, curved: boolean): ReturnType<typeof drawn> {
  const beside = (i: number): Point | undefined => places[i] ?? (closed ? places.at(i < 0 ? -1 : 0) : undefined);
  return drawn([{ path: 0, closed, nodes: places.map((at, i) => (curved ? smooth(at, beside(i - 1), beside(i + 1)) : { at })) }], closed);
}

// The way without what sticks out where it closes, or undefined if its end does not come back to its beginning: they have to be
// `near`, and what sticks out no longer than `most`.
export function comeBack(way: readonly Point[], near: number, most: number): readonly Point[] | undefined {
  const within = (all: readonly Point[]): number => { let long = 0, i = 1; while (i < all.length / 2 && (long += distance(all[i - 1]!, all[i]!)) <= most) i++; return i; };
  const count = way.length, before = within(way), behind = within(way.toReversed()), step = Math.max(1, Math.floor(Math.max(before, behind) / 100));
  let best: readonly [from: number, to: number] | undefined, away = near;
  for (let from = 0; from < before; from += step) {
    for (let to = count - 1; to >= count - behind; to -= step) {
      const far = distance(way[from]!, way[to]!);
      if (far < away) [best, away] = [[from, to], far];
    }
  }
  const ring = best && way.slice(best[0], best[1] + (away > 0 ? 1 : 0)); // which does not repeat its first place
  return ring && ring.length > 3 && ring.some((at) => distance(at, ring[0]!) > 1.5 * near) ? ring : undefined;
}

// Through each in the direction from the one before to the one after.
function smooth(at: Point, before: Point | undefined, after: Point | undefined): Node {
  if (!before || !after) return { at };
  const along: Point = [after[0] - before[0], after[1] - before[1]], long = Math.hypot(...along) || 1;
  const beside = (other: Point, way: 1 | -1): Point => { const reach = (way * distance(at, other)) / 3 / long; return [at[0] + along[0] * reach, at[1] + along[1] * reach]; };
  return { at, in: beside(before, -1), out: beside(after, 1) };
}
