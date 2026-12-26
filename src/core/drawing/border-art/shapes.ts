// What the motifs of artistic borders are drawn with, on a tile of 20 by 20.
import type { Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { solid, type Item, type PathCommand, type PathData } from '../../paint/scene.ts';
import { ellipticalArc } from '../geometry/arc.ts';

export type Tint = string;                 // as 'C0282C'; '' is the border's own color
export interface Mark {
  readonly tint: Tint;
  readonly path: PathData;
  readonly width?: number;                 // of a line; absent: it is filled
}

const BY_LETTER: Readonly<Record<string, number>> = { M: 2, L: 2, C: 6, Q: 4 };
// An outline as SVG writes it, with large letters only.
function outline(text: string): PathData {
  return Array.from(text.matchAll(/([MLCQZ])([^MLCQZ]*)/g)).flatMap(([, letter = 'Z', rest = '']): PathCommand[] => {
    const numbers = rest.trim().split(/[\s,]+/).map(Number), size = entryOf(BY_LETTER, letter);
    return size ? Array.from({ length: Math.floor(numbers.length / size) }, (_, i) => [letter, ...numbers.slice(i * size, (i + 1) * size)] as unknown as PathCommand) : [['Z']];
  });
}

export const area = (tint: Tint, text: string): Mark => ({ tint, path: outline(text) });
export const line = (tint: Tint, width: number, text: string): Mark => ({ tint, path: outline(text), width });
export const box = (tint: Tint, x: number, y: number, width: number, height = width): Mark => area(tint, `M${x} ${y}L${x + width} ${y} ${x + width} ${y + height} ${x} ${y + height}Z`);
export const frame = (tint: Tint, line: number, x: number, y: number, width: number, height = width): Mark => ({ ...box(tint, x, y, width, height), width: line });

const ellipse = (x: number, y: number, rx: number, ry: number): PathData =>
  [['M', x + rx, y], ...ellipticalArc(x, y, rx, ry, 0, 2 * Math.PI).map((curve) => ['C', ...curve] as const), ['Z']];
export const dot = (tint: Tint, x: number, y: number, rx: number, ry = rx): Mark => ({ tint, path: ellipse(x, y, rx, ry) });
export const ring = (tint: Tint, width: number, x: number, y: number, rx: number, ry = rx): Mark => ({ tint, path: ellipse(x, y, rx, ry), width });

// Around a middle: a star, or, with one radius, a regular polygon.
export function star(tint: Tint, points: number, x: number, y: number, outer: number, inner?: number, turn = 0): Mark {
  const count = inner === undefined ? points : points * 2, corners = Array.from({ length: count }, (_, i) => {
    const angle = ((turn - 90) * Math.PI) / 180 + (i * 2 * Math.PI) / count, r = inner !== undefined && i % 2 ? inner : outer;
    return `${(x + r * Math.cos(angle)).toFixed(2)} ${(y + r * Math.sin(angle)).toFixed(2)}`;
  });
  return area(tint, `M${corners[0]}L${corners.slice(1).join(' ')}Z`);
}

// The same mark so many times around a middle.
export function around(count: number, x: number, y: number, marks: readonly Mark[], from = 0): Mark[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = ((from + (i * 360) / count) * Math.PI) / 180, [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return marks.map((mark) => moved(mark, (px, py) => [x + (px - x) * cos - (py - y) * sin, y + (px - x) * sin + (py - y) * cos]));
  }).flat();
}

export const moved = (mark: Mark, by: (x: number, y: number) => readonly [number, number]): Mark => ({
  ...mark, path: mark.path.map((command) => {
    const [letter, ...numbers] = command as readonly [string, ...number[]];
    return [letter, ...numbers.flatMap((value, i) => (i % 2 ? by(numbers[i - 1]!, value) : []))] as unknown as PathCommand;
  }),
});
export const shifted = (marks: readonly Mark[], dx: number, dy: number, scale = 1): Mark[] => marks.map((mark) => {
  const { width, ...rest } = moved(mark, (x, y) => [x * scale + dx, y * scale + dy]);
  return { ...rest, ...(width !== undefined && { width: width * scale }) };
});
export const mirrored = (marks: readonly Mark[]): Mark[] => marks.map((mark) => moved(mark, (x, y) => [20 - x, y]));
export const inTint = (marks: readonly Mark[], tint: Tint): Mark[] => marks.map((mark) => ({ ...mark, tint }));

export const toItem = ({ tint, path, width }: Mark, own: Rgba): Item => {
  const color: Rgba = tint ? [0, 2, 4].map((at) => parseInt(tint.slice(at, at + 2), 16)).concat(1) as unknown as Rgba : own;
  return width === undefined ? { type: 'path', path, fill: solid(color) } : { type: 'path', path, stroke: { paint: solid(color), width, cap: 'round', join: 'round' } };
};
