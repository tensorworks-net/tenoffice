// Pies with a height, seen at an angle: ellipses with a wall below them.
import type { Point } from '../../drawing/geometry/path.ts';
import { pathBounds } from '../../paint/bounds.ts';
import type { Item, PathCommand, PathData, Rect } from '../../paint/scene.ts';
import type { PlotView } from './data.ts';
import { polygon } from './lines.ts';
import { draw, tagged, type Kit } from './look.ts';
import { arc, onCircle, ringPath, roomForLabels, sliceLabels, slicesOf, wayOut, type Slice } from './round.ts';
import { fillLook } from './series-look.ts';
import { LIGHT, ROUND, shaded } from './solids.ts';

const HEIGHT = 0.25;                       // of the radius
const ELEVATION = 30;

export function drawPie3(plot: PlotView, area: Rect, kit: Kit): Item[] {
  const [series] = plot.series, { rotationX = ELEVATION, rotationY = 0, height = 100 } = kit.chart.view ?? {};
  if (!series) return [];
  const up = (Math.min(Math.max(rotationX, 5), 90) * Math.PI) / 180, squash = Math.sin(up), thick = (HEIGHT * Math.min(Math.max(height, 5), 500) * Math.cos(up)) / 100;
  const farthest = wayOut([series]);
  const outside = roomForLabels([series], Math.min(area.width, area.height) / 2, kit), across = area.width / 2 - outside, down = area.height - 2 * outside;
  const radius = Math.max(1, Math.min(across / (1 + farthest), down / (2 * squash * (1 + farthest) + thick))), deep = radius * thick;
  const center: Point = [area.x + area.width / 2, area.y + (area.height - deep) / 2];
  const slices = slicesOf(series, series.points, rotationY, center, 0, radius, true).map((slice): Slice => ({ ...slice, squash, center: [slice.center[0], center[1] + (slice.center[1] - center[1]) * squash] }));

  const flat = (path: PathData, { center: [, y] }: Slice, by = 0): PathCommand[] => path.map(([name, ...values]) => [name, ...values.map((value, i) => (i % 2 ? y + (value - y) * squash + by : value))] as unknown as PathCommand);
  const looks = new Map(slices.map((slice) => { const { effects: _, ...look } = fillLook(slice.view, slice.point.index, kit); return [slice, look]; }));
  const source = ({ view, point }: Slice) => ({ element: 'series', series: view.index, point: point.index }) as const;

  // Walls hang below: those at the back first, and all of them before the tops, which cover them.
  const walls = slices.toSorted((a, b) => offFront(b) - offFront(a)).flatMap((slice) => {
    const items: Item[] = [], look = shaded(looks.get(slice)!, LIGHT.side), whole = slice.to - slice.from > 359.99;
    if (!whole) {
      for (const [angle, facing] of [[slice.from, -1], [slice.to, 1]] as const) {
        if (Math.sin((angle * Math.PI) / 180) * facing <= 0.001) continue; // this cut looks away
        const [[x, y]] = [onCircle(slice.center, radius, angle)], rim = slice.center[1] + (y - slice.center[1]) * squash;
        items.push(...draw(kit, polygon([slice.center, [x, rim], [x, rim + deep], [slice.center[0], slice.center[1] + deep]]), look));
      }
    }
    for (const [from, to] of frontArcs(slice.from, slice.to)) {
      const path: PathData = [
        ...flat([['M', ...onCircle(slice.center, radius, from)], ...arc(slice.center, radius, from, to)], slice),
        ...flat([['L', ...onCircle(slice.center, radius, to)], ...arc(slice.center, radius, to, from), ['Z']], slice, deep),
      ];
      const [cx, cy] = slice.center;
      items.push(...draw(kit, path, look, { box: pathBounds(path) }), { type: 'path', path, fill: { type: 'linear', from: [cx - radius, cy], to: [cx + radius, cy], stops: ROUND } });
    }
    return tagged(items, source(slice));
  });
  const tops = slices.flatMap((slice) => draw(kit, flat(ringPath(slice.center, 0, radius, slice.from, slice.to), slice), looks.get(slice)!, {
    box: { x: slice.center[0] - radius, y: slice.center[1] - radius * squash, width: 2 * radius, height: 2 * radius * squash }, source: source(slice),
  }));
  return [...walls, ...tops, ...sliceLabels(slices, kit)];
}

// How many degrees a slice ends before the front, at 180° clockwise from the top, or begins behind it. Whichever is nearer
// hides what is seen of the cut between two slices.
function offFront({ from, to }: Slice): number {
  const front = 180 + 360 * Math.ceil((from - 180) / 360); // the first from where it begins
  return front <= to ? 0 : Math.min(front - to, from - front + 360);
}

// The parts of an arc that face the front, from 90° to 270° clockwise from the top.
function frontArcs(from: number, to: number): (readonly [number, number])[] {
  const arcs: (readonly [number, number])[] = [];
  for (let turn = Math.floor(from / 360) * 360; turn < to; turn += 360) {
    const start = Math.max(from, turn + 90), end = Math.min(to, turn + 270);
    if (end - start > 0.01) arcs.push([start, end]);
  }
  return arcs;
}
