// Ellipses and what is cut from them, as Bézier curves. Angles are degrees clockwise from the right, as y goes down, and
// those of the circle the ellipse was squeezed from.
import type { PathCommand } from '../paint/scene.ts';

export interface Ellipse {
  readonly x: number;                      // of the center
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
}

export const ellipseIn = (left: number, top: number, right: number, bottom: number): Ellipse =>
  ({ x: (left + right) / 2, y: (top + bottom) / 2, rx: Math.abs(right - left) / 2, ry: Math.abs(bottom - top) / 2 });

// From a move to its start on: whoever goes on from another point leaves that out or makes it a line.
export function arcPath({ x, y, rx, ry }: Ellipse, start: number, sweep: number): PathCommand[] {
  sweep = Math.max(-360, Math.min(360, sweep));
  const count = Math.max(1, Math.ceil(Math.abs(sweep) / 90 - 1e-6)), step = (sweep / count) * (Math.PI / 180);
  const reach = (4 / 3) * Math.tan(step / 4);
  let angle = start * (Math.PI / 180);
  const path: PathCommand[] = [['M', x + rx * Math.cos(angle), y + ry * Math.sin(angle)]];
  for (let i = 0; i < count; i++, angle += step) {
    const cos = Math.cos(angle), sin = Math.sin(angle), nextCos = Math.cos(angle + step), nextSin = Math.sin(angle + step);
    path.push([
      'C',
      x + rx * (cos - reach * sin), y + ry * (sin + reach * cos),
      x + rx * (nextCos + reach * nextSin), y + ry * (nextSin - reach * nextCos),
      x + rx * nextCos, y + ry * nextSin,
    ]);
  }
  return path;
}

export const ellipsePath = (ellipse: Ellipse): PathCommand[] => [...arcPath(ellipse, 0, 360), ['Z']];

export function roundRectPath(left: number, top: number, right: number, bottom: number, rx: number, ry: number): PathCommand[] {
  rx = Math.min(Math.abs(rx), Math.abs(right - left) / 2) * Math.sign(right - left);
  ry = Math.min(Math.abs(ry), Math.abs(bottom - top) / 2) * Math.sign(bottom - top);
  const corners = [[right - rx, bottom - ry, 0], [left + rx, bottom - ry, 90], [left + rx, top + ry, 180], [right - rx, top + ry, 270]] as const;
  const path = corners.flatMap(([x, y, start]) => lineFirst(arcPath({ x, y, rx, ry }, start, 90)));
  return [['M', right, bottom - ry], ...path.slice(1), ['Z']];
}

// The arc, reached by a line instead of a move.
export const lineFirst = ([first, ...rest]: readonly PathCommand[]): PathCommand[] => [['L', first![1]!, first![2]!], ...rest];

// The angle at which a line from the center to a point crosses the ellipse.
export const angleTo = ({ x, y, rx, ry }: Ellipse, toX: number, toY: number): number =>
  (Math.atan2((toY - y) / (ry || 1), (toX - x) / (rx || 1)) * 180) / Math.PI;
