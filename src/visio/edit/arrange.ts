// Moving shapes, making them larger, turning, mirroring and lining them up. A line that holds on to shapes goes where these
// go: moved by itself, it lets go of them.
import type { Edit } from '../../core/document/op.ts';
import { alignFrames, distributeFrames, type AlignTo } from '../../core/drawing/edit/align.ts';
import { flipFrames, resizeFrames, rotateFrames, type Handle, type ResizeOptions } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Frame } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { sizeOf } from '../resolve/pages.ts';
import type { VisioDocument } from '../model.ts';
import { isLocked, nothing, pathTo, pickedIn, type Command, type Picked, type ShapeSelection } from './context.ts';
import { frameOf, isLine, setFrames } from './frames.ts';
import { hold, holdOf } from './glue.ts';

export type { AlignTo, Handle, ResizeOptions };

const pageOf = (drawing: VisioDocument, { view }: Picked) => sizeOf(drawing, view.page.contents);

function rearrange(drawing: VisioDocument, selection: ShapeSelection, picked: readonly Picked[], change: (frames: readonly Frame[]) => readonly Frame[]): Edit<ShapeSelection> {
  if (!picked.length) return nothing(selection);
  const draft = new Draft(drawing), ids = new Set(picked.map(({ shape }) => shape.id)), isAlone = picked.every(({ view }) => isLine(view));
  // Lines between shapes follow these and are not asked
  const free = picked.filter(({ path, view }) => {
    if (!isLine(view)) return true;
    const held = (['Begin', 'End'] as const).flatMap((end) => { const to = holdOf(view, end); return to ? [{ end, to }] : []; });
    if (held.length && !isAlone && held.every(({ to: { shape } }) => ids.has(shape) || pathTo(drawing, path, shape) === undefined)) return false;
    for (const { end, to } of held) if (!ids.has(to.shape)) hold(draft, path, end, undefined);
    return true;
  });
  const before = free.map((one) => frameOf(one.view, pageOf(drawing, one)));
  if (free.length) setFrames(draft, change(before).map((frame, i) => ({ path: free[i]!.path, frame })));
  return { ops: draft.ops, selection };
}

const movable = (drawing: VisioDocument, selection: ShapeSelection): Picked[] => pickedIn(drawing, selection).filter(({ view }) => !(isLocked(view, 'MoveX') && isLocked(view, 'MoveY')));

export const moveShapes: Command<[by: readonly [dx: number, dy: number]]> = (drawing, selection, [dx, dy]) => {
  const picked = movable(drawing, selection);
  return dx || dy ? rearrange(drawing, selection, picked, (frames) => frames.map((frame) => ({ ...frame, x: frame.x + dx, y: frame.y + dy }))) : nothing(selection);
};

// By one of the eight handles of the box around them.
export const resizeShapes: Command<[handle: Handle, by: readonly [dx: number, dy: number], options?: ResizeOptions]> = (drawing, selection, handle, by, options) => {
  const picked = pickedIn(drawing, selection).filter(({ view }) => !(isLocked(view, 'Width') && isLocked(view, 'Height')));
  return rearrange(drawing, selection, picked, (frames) => resizeFrames(frames, handle, by, { ...options, ...(picked.some(({ view }) => isLocked(view, 'Aspect')) && { proportional: true }) }));
};

export const rotateShapes: Command<[degrees: number, options?: { readonly each?: boolean }]> = (drawing, selection, degrees, { each } = {}) =>
  rearrange(drawing, selection, pickedIn(drawing, selection).filter(({ view }) => !isLocked(view, 'Rotate')), (frames) => (each ? frames.flatMap((frame) => rotateFrames([frame], degrees)) : rotateFrames(frames, degrees)));

export const flipShapes: Command<[direction: 'horizontal' | 'vertical']> = (drawing, selection, direction) => rearrange(drawing, selection, pickedIn(drawing, selection), (frames) => flipFrames(frames, direction));

export interface ShapePlacement { readonly x?: number; readonly y?: number; readonly width?: number; readonly height?: number; readonly rotation?: number }
// The box around them, or its size, by number. The angle is each one's own.
export const placeShapes: Command<[to: ShapePlacement]> = (drawing, selection, { x, y, width, height, rotation }) => rearrange(drawing, selection, pickedIn(drawing, selection), (frames) => frames.map((frame) => {
  const wide = width ?? frame.width, high = height ?? frame.height;
  return { ...frame, x: x ?? frame.x, y: y ?? frame.y, width: wide, height: high, ...(rotation !== undefined && { rotation: ((rotation % 360) + 360) % 360 }) };
}));

// To each other, or within a box, as that of the page.
export const alignShapes: Command<[to: AlignTo, within?: Rect]> = (drawing, selection, to, within) => rearrange(drawing, selection, movable(drawing, selection), (frames) => alignFrames(frames, to, within));
export const distributeShapes: Command<[direction: 'horizontal' | 'vertical', within?: Rect]> = (drawing, selection, direction, within) => rearrange(drawing, selection, movable(drawing, selection), (frames) => distributeFrames(frames, direction, within));
