// Lines around and between shapes, as items: arrowheads, lines made of two or three, and lines inside the edge, none of
// which a plain stroke can do.
import type { Line, LineEnd } from '../model.ts';
import { flatten, offsetPolyline, pathOf, pointAlong, reversed, subpaths, trimStart, type Point, type Subpath } from '../geometry/path.ts';
import type { Item, PathData, Rect, Stroke } from '../../paint/scene.ts';
import { entryOf } from '../../entries.ts';
import { ellipticalArc } from '../geometry/arc.ts';
import type { PaintEnvironment } from './environment.ts';
import { lineStroke } from './line.ts';

// Where the lines of a compound one are and how wide, from its left edge, as fractions of the whole.
const COMPOUNDS: Readonly<Record<string, readonly (readonly [middle: number, width: number])[]>> = {
  double: [[1 / 6, 1 / 3], [5 / 6, 1 / 3]],
  thickThin: [[0.3, 0.6], [0.9, 0.2]],
  thinThick: [[0.1, 0.2], [0.7, 0.6]],
  triple: [[1 / 12, 1 / 6], [0.5, 1 / 3], [11 / 12, 1 / 6]],
};

export const compoundBands = (kind: Line['compound']) => entryOf(COMPOUNDS, kind ?? '');

export function lineItems(paths: readonly PathData[], line: Line | undefined, environment: PaintEnvironment, box: Rect, rotation = 0): Item[] {
  const stroke = lineStroke(line, environment, box, rotation);
  if (!line || !stroke) return [];
  const parts = compoundBands(line.compound);
  const drawn = (path: PathData): Item[] => (parts ? flatten(path).flatMap((polyline) => parts.map(([middle, width]): Item => ({
    type: 'path', path: offsetPolyline(polyline, (middle - 0.5) * stroke.width), stroke: { ...stroke, width: stroke.width * width },
  }))) : [{ type: 'path', path, stroke }]);
  return paths.flatMap((path): Item[] => {
    if (hasEnd(line.head) || hasEnd(line.tail)) return subpaths(path).flatMap((subpath) => (subpath.closed ? drawn(pathOf(subpath)) : withEnds(subpath, line, stroke, drawn)));
    if (line.align === 'inside' && !parts && path.at(-1)?.[0] === 'Z') return [{ type: 'group', clip: path, items: [{ type: 'path', path, stroke: { ...stroke, width: stroke.width * 2 } }] }];
    return drawn(path);
  });
}

// ---- arrowheads ----

const hasEnd = (end: LineEnd | undefined): boolean => end !== undefined && end.type !== 'none';

const SIZES = { small: 2, medium: 3, large: 5 } as const;
const LEAST_WIDTH = 2;                     // thinner lines get the heads of one this wide

function withEnds(subpath: Subpath, line: Line, stroke: Stroke, drawn: (path: PathData) => Item[]): Item[] {
  const start = headOf(subpath, line.head, stroke), end = headOf(reversed(subpath), line.tail, stroke);
  let rest = subpath;
  if (start?.covers) rest = trimStart(rest, start.covers);
  if (end?.covers) rest = reversed(trimStart(reversed(rest), end.covers));
  return [...drawn(pathOf(rest)), ...(start ? [start.item] : []), ...(end ? [end.item] : [])];
}

interface Head {
  readonly item: Item;
  readonly covers: number;                 // how much of the line it takes the place of
}

// The head at the start of a subpath, pointing away from it.
function headOf(subpath: Subpath, end: LineEnd | undefined, { paint, width }: Stroke): Head | undefined {
  if (!end || end.type === 'none') return undefined;
  const unit = Math.max(width, LEAST_WIDTH), across = SIZES[end.width ?? 'medium'] * unit, along = SIZES[end.length ?? 'medium'] * unit;
  const tip = subpath.segments[0]![0]!, inner = pointAlong(subpath, along);
  const length = Math.hypot(tip[0] - inner[0], tip[1] - inner[1]);
  const [dx, dy] = length ? [(tip[0] - inner[0]) / length, (tip[1] - inner[1]) / length] : [-1, 0];
  const at = (back: number, side: number): Point => [tip[0] - dx * back - dy * side, tip[1] - dy * back + dx * side];
  const polygon = (...points: Point[]): PathData => [['M', ...points[0]!], ...points.slice(1).map((point) => ['L', ...point] as const), ['Z']];
  const filled = (path: PathData, covers: number): Head => ({ item: { type: 'path', path, fill: paint }, covers });
  switch (end.type) {
    case 'triangle': return filled(polygon(tip, at(along, across / 2), at(along, -across / 2)), along * 0.9);
    case 'stealth': return filled(polygon(tip, at(along, across / 2), at(along * 0.6, 0), at(along, -across / 2)), along * 0.55);
    case 'diamond': return filled(polygon(at(-along / 2, 0), at(0, across / 2), at(along / 2, 0), at(0, -across / 2)), 0);
    case 'oval': {
      const curves = ellipticalArc(0, 0, along / 2, across / 2, 0, 2 * Math.PI).map(([x1, y1, x2, y2, x, y]) => ['C', ...at(x1, y1), ...at(x2, y2), ...at(x, y)] as const);
      return filled([['M', ...at(along / 2, 0)], ...curves, ['Z']], 0);
    }
    case 'arrow': {
      // An open one is drawn with the line's own pen. It is moved in so that its point ends where the line does.
      const slope = across / 2 / along, inset = (width / 2) * Math.sqrt(1 + 1 / slope ** 2);
      const path: PathData = [['M', ...at(inset + along, across / 2)], ['L', ...at(inset, 0)], ['L', ...at(inset + along, -across / 2)]];
      return { item: { type: 'path', path, stroke: { paint, width, cap: 'round', join: 'miter' } }, covers: inset };
    }
  }
}
