// Outlines in svg:d and draw:points, in the box that svg:viewBox gives them (§19.531, §19.572), as SVG has them.
import { ellipticalArc } from '../drawing/geometry/arc.ts';
import type { CustomGeometry, GeometryCommand, GeometryPath } from '../drawing/model.ts';
import { entryOf } from '../entries.ts';
import { isNowhere, pathBounds } from '../paint/bounds.ts';
import type { PathCommand, PathData } from '../paint/scene.ts';
import { round } from './values.ts';

const OPERANDS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
type Point = readonly [x: number, y: number];

export function parsePath(text: string | undefined): PathData {
  const path: PathCommand[] = [];
  let at: Point = [0, 0], start: Point = at, control: Point | undefined, curve = '';
  for (const [, letter = '', rest = ''] of (text ?? '').matchAll(/([a-df-z])([^a-df-z]*)/gi)) {
    const name = letter.toUpperCase(), relative = letter !== name, size = entryOf(OPERANDS, name);
    if (size === undefined) continue;
    // The flags of an arc may stand without a space between them.
    const numbers = (name === 'A' ? separateFlags(rest) : rest).match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
    if (!size) {
      path.push(['Z']);
      at = start;
      control = undefined;
      continue;
    }
    for (let i = 0; i + size <= numbers.length; i += size) {
      const values = numbers.slice(i, i + size), point = (index: number): Point => [values[index]! + (relative ? at[0] : 0), values[index + 1]! + (relative ? at[1] : 0)];
      const mirrored = (family: string): Point => (control && family.includes(curve) ? [2 * at[0] - control[0], 2 * at[1] - control[1]] : at);
      let to: Point = at, next: Point | undefined;
      if (name === 'M' || name === 'L') {
        to = point(0);
        if (name === 'M' && i === 0) {
          path.push(['M', ...to]);
          start = to;
        } else path.push(['L', ...to]);
      } else if (name === 'H' || name === 'V') {
        to = name === 'H' ? [values[0]! + (relative ? at[0] : 0), at[1]] : [at[0], values[0]! + (relative ? at[1] : 0)];
        path.push(['L', ...to]);
      } else if (name === 'C' || name === 'S') {
        const first = name === 'C' ? point(0) : mirrored('CS');
        next = point(size - 4);
        to = point(size - 2);
        path.push(['C', ...first, ...next, ...to]);
      } else if (name === 'Q' || name === 'T') {
        next = name === 'Q' ? point(0) : mirrored('QT');
        to = point(size - 2);
        path.push(['Q', ...next, ...to]);
      } else {
        to = point(5);
        path.push(...svgArc(at, to, values as [number, number, number, number, number]));
      }
      [at, control, curve] = [to, next, name];
    }
  }
  return path;
}

const separateFlags = (text: string): string => {
  const parts = text.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[01]/gi) ?? [], out: string[] = [];
  let queue = parts.join(' ');
  while (queue.trim()) {
    const match = /^\s*(\S+)\s+(\S+)\s+(\S+)\s+([01])\s*([01])\s*(\S+)\s+(\S+)/.exec(queue);
    if (!match) break;
    out.push(match.slice(1).join(' '));
    queue = queue.slice(match[0].length);
  }
  return out.join(' ');
};

// An arc by its end, as SVG has it, by its center (SVG 1.1, F.6.5).
function svgArc(from: Point, to: Point, [rx, ry, turn, large, clockwise]: readonly [number, number, number, number, number]): PathCommand[] {
  let [a, b] = [Math.abs(rx), Math.abs(ry)];
  if (!a || !b || (from[0] === to[0] && from[1] === to[1])) return [['L', ...to]];
  const phi = (turn * Math.PI) / 180, [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const [dx, dy] = [(from[0] - to[0]) / 2, (from[1] - to[1]) / 2], x = cos * dx + sin * dy, y = cos * dy - sin * dx;
  const over = (x / a) ** 2 + (y / b) ** 2;
  if (over > 1) [a, b] = [a * Math.sqrt(over), b * Math.sqrt(over)];
  const root = Math.sqrt(Math.max(0, (a * a * b * b - a * a * y * y - b * b * x * x) / (a * a * y * y + b * b * x * x))) * (Boolean(large) === Boolean(clockwise) ? -1 : 1);
  const [cx, cy] = [(root * a * y) / b, (-root * b * x) / a];
  const center: Point = [cos * cx - sin * cy + (from[0] + to[0]) / 2, sin * cx + cos * cy + (from[1] + to[1]) / 2];
  const begin = Math.atan2((y - cy) / b, (x - cx) / a);
  let sweep = Math.atan2((-y - cy) / b, (-x - cx) / a) - begin;
  if (clockwise && sweep < 0) sweep += 2 * Math.PI;
  if (!clockwise && sweep > 0) sweep -= 2 * Math.PI;
  const place = (px: number, py: number): Point => [center[0] + cos * px - sin * py, center[1] + sin * px + cos * py];
  return ellipticalArc(0, 0, a, b, begin, sweep).map(([x1, y1, x2, y2, endX, endY]) => ['C', ...place(x1, y1), ...place(x2, y2), ...place(endX, endY)] as const);
}

const NAMES = { M: 'moveTo', L: 'lineTo', C: 'cubicTo', Q: 'quadTo' } as const;

// The path of a shape whose box is the view box, or the path's own bounds where there is none. Boxes without a width
// (upright lines) get one, for coordinates are parts of it.
export function geometryOf(path: PathData, viewBox: string | undefined, isLine = false): CustomGeometry {
  const box = (viewBox ?? '').trim().split(/[\s,]+/).map(Number), given = box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0;
  const bounds = given ? { x: box[0]!, y: box[1]!, width: box[2]!, height: box[3]! } : isNowhere(pathBounds(path)) ? { x: 0, y: 0, width: 1, height: 1 } : pathBounds(path);
  const width = Math.max(1, bounds.width), height = Math.max(1, bounds.height);
  // Whole numbers, fine enough
  const zoom = Math.max(1, Math.ceil(10_000 / Math.max(width, height)));
  const across = (x: number): number => Math.round((x - bounds.x) * zoom) + 0, down = (y: number): number => Math.round((y - bounds.y) * zoom) + 0;
  const commands = path.map(([letter, ...at]): GeometryCommand =>
    (letter === 'Z' ? ['close'] : [NAMES[letter], ...at.map((of, i) => (i % 2 ? down(of) : across(of)))] as unknown as GeometryCommand));
  const open = isLine || !path.some(([letter]) => letter === 'Z');
  return { paths: [alternately({ width: Math.round(width * zoom), height: Math.round(height * zoom), ...(open && { fill: 'none' }), commands })] };
}

// One outline in another is a hole, whichever way it goes round.
export const alternately = (path: GeometryPath): GeometryPath => (path.commands.filter(([name]) => name === 'moveTo').length > 1 ? { ...path, rule: 'evenodd' } : path);

export function parsePoints(text: string | undefined, closed: boolean): PathData {
  const numbers = text?.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
  const points = Array.from({ length: Math.floor(numbers.length / 2) }, (_, i): PathCommand => [i ? 'L' : 'M', numbers[i * 2]!, numbers[i * 2 + 1]!]);
  return closed && points.length ? [...points, ['Z']] : points;
}

export const formatPath = (path: PathData, scale = 1): string =>
  path.map(([letter, ...at]) => (letter === 'Z' ? 'Z' : letter + at.map((of) => round(of * scale, 0)).join(' '))).join(' ');
