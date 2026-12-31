// Moving shapes, making them larger, turning, mirroring and lining them up. A line that holds on to shapes goes where these
// go: moved by itself, it lets go of them. What is in a container goes where that goes, and callouts where their shapes go.
import type { Edit, Path } from '../../core/document/op.ts';
import { alignFrames, distributeFrames, type AlignTo } from '../../core/drawing/edit/align.ts';
import { flipFrames, resizeFrames, rotateFrames, type Handle, type Placement, type ResizeOptions } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Frame } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { sizeOf } from '../resolve/pages.ts';
import { alongWith, isContainer } from '../resolve/relations.ts';
import type { SheetView } from '../resolve/sheets.ts';
import type { VisioDocument } from '../model.ts';
import { contentsAt, isLocked, nothing, pathTo, pickedIn, selectShapes, type Command, type Picked, type ShapeSelection } from './context.ts';
import { frameOf, isLine, setFrames, type Framed } from './frames.ts';
import { hold, holdOf, type End } from './glue.ts';
import { shifted } from './structure.ts';

export type { AlignTo, Handle, ResizeOptions };

const pageOf = (drawing: VisioDocument, { view }: Picked) => sizeOf(drawing, view.page.contents);

function rearrange(drawing: VisioDocument, selection: ShapeSelection, picked: readonly Picked[], change: (frames: readonly Frame[]) => readonly Frame[], { anyway, ...method }: Pick<Framed, 'typed' | 'handle'> & { readonly anyway?: boolean } = {}): Edit<ShapeSelection> {
  if (!picked.length) return nothing(selection);
  const draft = new Draft(drawing), ids = new Set(picked.map(({ shape }) => shape.id)), isAlone = picked.every(({ view }) => isLine(view)), carried = carriedBy(picked), all = new Set([...ids, ...Array.from(carried.keys(), ({ id }) => id)]);
  // Lines between shapes follow these and are not asked. Of one that hangs on with one end only the other end goes along
  const free = picked.flatMap((one): (Picked & { readonly ends?: readonly End[] })[] => {
    const { path, view } = one;
    if (!isLine(view)) return [one];
    const held = ENDS.flatMap((end) => { const to = holdOf(view, end); return to ? [{ end, to }] : []; }), stays = ({ shape }: { readonly shape: string }): boolean => all.has(shape) || pathTo(drawing, path, shape) === undefined;
    if (held.length === 2 && !isAlone && held.every(({ to }) => stays(to))) return [];
    for (const { end, to } of held) if (!all.has(to.shape)) hold(draft, path, end, undefined);
    const kept = held.filter(({ to }) => all.has(to.shape)).map(({ end }) => end);
    return kept.length && !isAlone ? [{ ...one, ends: ENDS.filter((end) => !kept.includes(end)) }] : [one];
  });
  const before = free.map((one) => frameOf(one.view, pageOf(drawing, one)));
  if (!free.length) return { ops: draft.ops, selection };
  const after = change(before), framed: Framed[] = after.map((frame, i) => ({ path: free[i]!.path, frame, ...method, ...(free[i]!.ends && { ends: free[i]!.ends! }) }));
  // What only goes somewhere else takes along what is in it. What is made larger or turned does not
  const withShape = Map.groupBy(carried, ([, id]) => id);
  for (const [i, { shape }] of free.entries()) {
    const children = withShape.get(shape.id);
    if (!children) continue;
    const was = before[i]!, now = after[i]!, by = [now.x - was.x, now.y - was.y] as const;
    if (now.width !== was.width || now.height !== was.height || (now.rotation ?? 0) !== (was.rotation ?? 0) || now.flipH !== was.flipH || now.flipV !== was.flipV) continue;
    const views = new Map(children.map(([view]) => [view, by]));
    framed.push(...shifted(views, pageOf(drawing, free[i]!), free[i]!.path.slice(0, 2)));
  }
  setFrames(draft, framed, anyway);
  return { ops: draft.ops, selection };
}

const ENDS = ['Begin', 'End'] as const;
// What goes along with shapes without having been picked itself, each with the one that takes it along.
function carriedBy(picked: readonly Picked[]): ReadonlyMap<SheetView, string> {
  const given = new Set(picked.map(({ view }) => view)), all = new Map<SheetView, string>();
  for (const { view, shape } of picked) for (const one of alongWith([view])) if (!given.has(one) && !all.has(one)) all.set(one, shape.id);
  return all;
}

// What is in a container that is picked as well goes where that goes.
const outermost = (picked: readonly Picked[]): readonly Picked[] => {
  const inside = new Set(picked.flatMap(({ view }) => (isContainer(view) ? alongWith([view]) : []))), rest = picked.filter(({ view }) => !inside.has(view));
  return rest.length ? rest : picked;      // two people may have put two containers into each other
};
const movable = (drawing: VisioDocument, selection: ShapeSelection): Picked[] => outermost(pickedIn(drawing, selection)).filter(({ view }) => !(isLocked(view, 'MoveX') && isLocked(view, 'MoveY')));

export const moveShapes: Command<[by: readonly [dx: number, dy: number]]> = (drawing, selection, [dx, dy]) => {
  const picked = movable(drawing, selection);
  return dx || dy ? rearrange(drawing, selection, picked, (frames) => frames.map((frame) => ({ ...frame, x: frame.x + dx, y: frame.y + dy }))) : nothing(selection);
};

// All that is on a page, for it has other edges now. What is locked in its place goes along.
export const moveAll = (drawing: VisioDocument, page: Path, [dx, dy]: readonly [dx: number, dy: number]): Edit<ShapeSelection> => {
  const all = selectShapes(...(contentsAt(drawing, page)?.shapes ?? []).map((_, i) => [...page, 'shapes', i]));
  return dx || dy ? rearrange(drawing, all, pickedIn(drawing, all), (frames) => frames.map((frame) => ({ ...frame, x: frame.x + dx, y: frame.y + dy })), { anyway: true }) : nothing(all);
};

// By one of the eight handles of the box around them.
export const resizeShapes: Command<[handle: Handle, by: readonly [dx: number, dy: number], options?: ResizeOptions]> = (drawing, selection, handle, by, options) => {
  const picked = pickedIn(drawing, selection).filter(({ view }) => !(isLocked(view, 'Width') && isLocked(view, 'Height')));
  return rearrange(drawing, selection, picked, (frames) => resizeFrames(frames, handle, by, { ...options, ...(picked.some(({ view }) => isLocked(view, 'Aspect')) && { proportional: true }) }), picked.length === 1 ? { handle: options?.centered ? 'center' : handle } : {});
};

export const rotateShapes: Command<[degrees: number, options?: { readonly each?: boolean }]> = (drawing, selection, degrees, { each } = {}) =>
  rearrange(drawing, selection, pickedIn(drawing, selection).filter(({ view }) => !isLocked(view, 'Rotate')), (frames) => (each ? frames.flatMap((frame) => rotateFrames([frame], degrees)) : rotateFrames(frames, degrees)));

export const flipShapes: Command<[direction: 'horizontal' | 'vertical']> = (drawing, selection, direction) => rearrange(drawing, selection, pickedIn(drawing, selection), (frames) => flipFrames(frames, direction));

export type ShapePlacement = Placement;
// The box around them, or its size, by number. The angle is each one's own.
export const placeShapes: Command<[to: ShapePlacement]> = (drawing, selection, to) => rearrange(drawing, selection, pickedIn(drawing, selection), (frames) => frames.map((frame) => ({
  ...frame, x: to.x ?? frame.x, y: to.y ?? frame.y, width: to.width ?? frame.width, height: to.height ?? frame.height,
  ...(to.rotation !== undefined && { rotation: ((to.rotation % 360) + 360) % 360 }),
})), { typed: to });

// To each other, or within a box, as that of the page.
export const alignShapes: Command<[to: AlignTo, within?: Rect]> = (drawing, selection, to, within) => rearrange(drawing, selection, movable(drawing, selection), (frames) => alignFrames(frames, to, within));
export const distributeShapes: Command<[direction: 'horizontal' | 'vertical', within?: Rect]> = (drawing, selection, direction, within) => rearrange(drawing, selection, movable(drawing, selection), (frames) => distributeFrames(frames, direction, within));
