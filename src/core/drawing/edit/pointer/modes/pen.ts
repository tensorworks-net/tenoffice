// Writing and marking by hand, as on paper: each stroke is a line of its own, which every format keeps and every program shows and edits.
// They stay in the hand until another tool is taken, and what they have made is not selected.
import type { Color } from '../../../../color.ts';
import type { Drawing } from '../../../model.ts';
import type { NewDrawing } from '../../insert.ts';
import { drawn } from '../../points.ts';
import type { Point } from '../../transform.ts';
import type { Tool } from '../drag.ts';
import { distance } from '../grips.ts';
import { fitted } from './fit.ts';

export interface Pen {
  readonly color?: Color;
  readonly width?: number;                 // points
}

const NAME = 'Ink', LEAST = 0.75, TREMBLE = 0.3; // points that make a stroke, and that it may be beside the hand: small letters keep their form
const BLACK: Color = { rgb: '000000' }, YELLOW: Color = { rgb: 'FFFF00' };

export const pen = ({ color = BLACK, width = 1.5 }: Pen = {}): Tool => ({
  stays: true, isLeft: true,
  trace(way) {
    const fill = { type: 'solid', color } as const;
    if (!way.some((at) => distance(at, way[0]!) >= LEAST)) return dot(way[0]!, width, { fill, line: { fill: { type: 'none' } } });
    return { type: 'shape', name: NAME, ...drawn([{ path: 0, closed: false, nodes: fitted(way, TREMBLE) }], false), fill: { type: 'none' }, line: { fill, width, cap: 'round', join: 'round' } };
  },
});

// What is below it can be read.
export const highlighter = ({ color = YELLOW, width = 12 }: Pen = {}): Tool => pen({ color: { ...color, changes: [...(color.changes ?? []), ['alpha', 0.5]] }, width });

// Where the pen was only put down.
const dot = ([x, y]: Point, width: number, look: Pick<NewDrawing & { type: 'shape' }, 'fill' | 'line'>): NewDrawing =>
  ({ type: 'shape', name: NAME, geometry: { preset: 'ellipse' }, frame: { x: x - width / 2, y: y - width / 2, width, height: width }, ...look });

// A stroke that it touches goes as a whole.
export const eraser = (): Tool => ({ stays: true, erases: isInk });
export const isInk = ({ type, name }: Drawing): boolean => type === 'ink' || (type === 'shape' && /^Ink\b/.test(name ?? ''));
