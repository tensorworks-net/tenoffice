// Small painted things of plain paths and colors: what icons, buttons, marks in cells and form controls are made of.
import type { Rgba } from '../../core/color.ts';
import { type Item, type PathData, type Rect, rectPath, solid } from '../../core/paint/scene.ts';

// Of buttons and other things that Excel puts over cells.
export const FACE: Rgba = [253, 253, 253, 1], EDGE: Rgba = [171, 171, 171, 1], SIGN: Rgba = [68, 68, 68, 1];

export const filled = (path: PathData, color: Rgba): Item => ({ type: 'path', path, fill: solid(color) });
export const outlined = (path: PathData, color: Rgba, width = 1): Item =>
  ({ type: 'path', path, stroke: { paint: solid(color), width, cap: 'round', join: 'round' } });
export const framed = (box: Rect, color: Rgba, edge: Rgba, width: number): Item =>
  ({ type: 'path', path: rectPath(box), fill: solid(color), stroke: { paint: solid(edge), width } });

export const polygon = (...points: readonly (readonly [number, number])[]): PathData =>
  [...points.map(([x, y], i) => [i ? 'L' : 'M', x, y] as const), ['Z']];

export function circle(radius: number, x: number, y: number): PathData {
  const k = radius * 0.5523;
  return [
    ['M', x + radius, y], ['C', x + radius, y + k, x + k, y + radius, x, y + radius], ['C', x - k, y + radius, x - radius, y + k, x - radius, y],
    ['C', x - radius, y - k, x - k, y - radius, x, y - radius], ['C', x + k, y - radius, x + radius, y - k, x + radius, y], ['Z'],
  ];
}

// The tick in a check box.
export const tick = ({ x, y, width }: Rect, color: Rgba): Item => {
  const unit = width / 12;
  return outlined([['M', x + 2.5 * unit, y + 6.3 * unit], ['L', x + 5 * unit, y + 8.8 * unit], ['L', x + 9.7 * unit, y + 3.4 * unit]], color, 1.5 * unit);
};
