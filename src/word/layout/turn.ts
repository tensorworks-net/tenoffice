// Text that runs down or up: in cells, and in sections whose pages are laid out as if the paper had been turned.
import { IDENTITY, transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import type { InlineDrawing, TextDirection } from '../model.ts';
import type { Vertical } from './context.ts';

export type Turn = 90 | 270;

export const turnOf = (direction: TextDirection | undefined): Turn | undefined =>
  direction === 'down' || direction === 'eastAsian' || direction === 'downRotated' ? 90 : direction === 'up' ? 270 : undefined;

// Letters of East Asia stay upright, except in the directions whose names end in V ([MS-OI29500] 2.1.558).
export const verticalOf = (direction: TextDirection | undefined): Vertical => (direction === 'down' ? 'eastAsian' : undefined);

// From the coordinates of the text to those of the box it stands in, which is `width` by `height` as it is seen.
export const turnMatrix = (turn: Turn | undefined, width: number, height: number): Matrix =>
  (turn === 90 ? [0, 1, -1, 0, width, 0] : turn === 270 ? [0, -1, 1, 0, 0, height] : IDENTITY);

// Pictures in such text stand upright, with their height along its lines (word-stops-east-asian.docx VD1c and VD1d). From
// the coordinates of one to those of the text it takes the place `box` in.
export const uprightMatrix = (turn: Turn, { x, y, width, height }: Rect): Matrix => (turn === 90 ? [0, -1, 1, 0, x, y + height] : [0, 1, -1, 0, x + width, y]);
// The same as a frame has it, which turns about its middle.
export const uprightFrame = <Kind extends Rect & { readonly rotation?: number }>(turn: Turn, frame: Kind): Kind => ({
  ...frame, x: frame.x + (frame.width - frame.height) / 2, y: frame.y + (frame.height - frame.width) / 2, width: frame.height, height: frame.width,
  rotation: ((frame.rotation ?? 0) + 360 - turn) % 360,
});

type Sides = NonNullable<InlineDrawing['margin']>;
export const turnedSides = (turn: Turn, { top, right, bottom, left }: Sides): Sides =>
  (turn === 90 ? { top: right, right: bottom, bottom: left, left: top } : { top: left, right: top, bottom: right, left: bottom });

export function turnedRect(matrix: Matrix, { x, y, width, height }: Rect): Rect {
  const [x1, y1] = transformPoint(matrix, x, y), [x2, y2] = transformPoint(matrix, x + width, y + height);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}
