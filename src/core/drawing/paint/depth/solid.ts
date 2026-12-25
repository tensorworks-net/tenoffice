// The body behind a flat shape: its outline drawn out to the back (a:sp3d extrusionH). Of its sides those are painted that
// face the viewer, the farthest first; the shape itself, which hides them where it is in front, comes after them.
import type { Rgba } from '../../../color.ts';
import { flatten, isInside, type Point, type Polyline } from '../../geometry/path.ts';
import { solid, type Item, type PathData } from '../../../paint/scene.ts';
import { dot, type Vector, type View } from './camera.ts';

export interface Side {
  readonly path: PathData;
  readonly normal: Vector;                 // of length 1, away from the body
}

// The sides of outlines that begin at z = 0 and go back by `depth`.
export function sidesOf(outlines: readonly PathData[], depth: number, view: View): Side[] {
  const found: (Side & { readonly away: number })[] = [];
  for (const outline of outlines) {
    const lines = flatten(outline).filter(({ points }) => points.length > 1);
    for (const line of lines) {
      const { points } = line, outward = windingOf(line) * (isHole(line, lines) ? -1 : 1);
      const seen = points.map(([x, y]) => [view.at(x, y, 0), view.at(x, y, -depth)] as const);
      for (const [i, [x1, y1]] of points.entries()) {
        const next = (i + 1) % points.length, [x2, y2] = points[next]!, length = Math.hypot(x2 - x1, y2 - y1);
        const normal: Vector = [((y2 - y1) / length) * outward, ((x1 - x2) / length) * outward, 0], middle = [(x1 + x2) / 2, (y1 + y2) / 2, -depth / 2] as const;
        const toward = view.toward(...middle);
        if (!(dot(normal, toward) > 0)) continue;
        const [[a, b], [c, d]] = [seen[i]!, seen[next]!];
        found.push({ path: [['M', ...a], ['L', ...c], ['L', ...d], ['L', ...b], ['Z']], normal, away: awayFrom(middle, toward, view) });
      }
    }
  }
  return found.sort((a, b) => b.away - a.away);
}

// 1 where what is inside lies to the left as the points go, with y downwards: then the normals above point out of it.
function windingOf({ points }: Polyline): number {
  let area = 0, [px, py] = points.at(-1)!;
  for (const [x, y] of points) {
    area += px * y - x * py;
    [px, py] = [x, y];
  }
  return area >= 0 ? 1 : -1;
}

function isHole(line: Polyline, all: readonly Polyline[]): boolean {
  const [x, y] = line.points[0]!, others = all.filter((other) => other !== line);
  return others.length > 0 && isInside(others, [x, y], 'evenodd');
}

const awayFrom = (place: Vector, toward: Vector, { matrix }: View): number =>
  (matrix ? -dot(place, toward) / Math.hypot(...toward) : Math.hypot(...toward));

// Neighbors overlap by a hair, so that nothing shines through between them.
const SEAM = 0.4;
export const painted = ({ path }: Side, color: Rgba): Item => ({ type: 'path', path, fill: solid(color), stroke: { paint: solid(color), width: SEAM, join: 'round' } });

export type { Point };
