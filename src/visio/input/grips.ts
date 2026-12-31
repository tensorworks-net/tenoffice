// What selected shapes can be taken by: the handles for their size, the one for turning them, the yellow ones that they have
// themselves, the ends and the bends of a line. They are those of core/drawing/edit/pointer, so they look and behave as everywhere.
import type { Path } from '../../core/document/op.ts';
import { around } from '../../core/drawing/edit/arrange.ts';
import { sidesOf, type Grip, type Grips, type Outline, type PlacedGrip } from '../../core/drawing/edit/pointer/index.ts';
import { turn, type Point } from '../../core/drawing/edit/transform.ts';
import type { Frame } from '../../core/drawing/model.ts';
import { isLocked, pickedIn, selectShapes, type Picked, type ShapeSelection } from '../edit/context.ts';
import { controlsOf } from '../edit/controls.ts';
import { endsOf, frameOf, isLine } from '../edit/frames.ts';
import { holdOf } from '../edit/glue.ts';
import type { VisioDocument } from '../model.ts';
import { layerAllows, sizeOf, type PageSize } from '../resolve/pages.ts';
import type { Side } from '../edit/route.ts';
import { bendsOf } from '../edit/ways.ts';

export interface GripOptions {
  readonly tolerance: number;              // how near is on something, in points
}

const corners = ({ x, y, width, height, rotation = 0 }: Frame, by = 0): Point[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]) => {
  const [dx, dy] = turn([u * (width / 2 + by), v * (height / 2 + by)], rotation);
  return [x + width / 2 + dx, y + height / 2 + dy];
});

export function gripsOf(drawing: VisioDocument, selection: ShapeSelection, options: GripOptions): Grips {
  const picked = pickedIn(drawing, selection), [first] = picked;
  if (!first) return { outlines: [], grips: [] };
  const size = sizeOf(drawing, first.view.page.contents), groups: Outline[] = [];
  for (let end = first.path.length - 2; end > 3; end -= 2) {
    const [group] = pickedIn(drawing, selectShapes(first.path.slice(0, end)));
    if (group) groups.push({ corners: corners(frameOf(group.view, size)), isGroup: true });
  }
  const isMany = picked.length > 1, outlines = [...groups, ...picked.filter(({ view }) => !isLine(view)).map(({ view }): Outline => ({ corners: corners(frameOf(view, size)), ...(isMany && { isGroup: true }) }))];
  if (!isMany) return { outlines, grips: gripsOfOne(drawing, first, size, options) };
  const box = around(picked.map(({ view }) => frameOf(view, size)));
  return { outlines: [...outlines, { corners: corners(box) }], grips: gripsOfAll(picked, box, options) };
}

function gripsOfOne(drawing: VisioDocument, { path, view }: Picked, size: PageSize, options: GripOptions): PlacedGrip[] {
  const own = controlsOf(view, size).map(({ at }, handle): PlacedGrip => ({ grip: { does: 'adjust', handle }, at }));
  if (isLine(view)) {
    const [begin, end] = endsOf(view, size), bends = bendsOf(drawing, path); // by which it is led another way
    const ends = ([['start', 'Begin', begin], ['end', 'End', end]] as const).filter(([, name]) => !isLocked(view, name));
    return [...own, ...bends.map((at, node): PlacedGrip => ({ grip: { does: 'point', place: { contour: 0, node }, share: 0.5 }, at })), ...ends.map(([side, name, at]): PlacedGrip => ({ grip: { does: 'end', side }, at, ...(holdOf(view, name) && { isHeld: true }) }))];
  }
  if (view.is('NoObjHandles')) return own;
  const frame = frameOf(view, size), isSized = !(isLocked(view, 'Width') && isLocked(view, 'Height'));
  return [...own, ...(isSized ? sidesOf(frame, options).filter(({ handle }) => handle.length === 2 || !isLocked(view, /[ns]/.test(handle) ? 'Height' : 'Width')).map(({ handle, at }): PlacedGrip => ({ grip: { does: 'resize', handle }, at })) : []),
    ...(isLocked(view, 'Rotate') ? [] : [turning(frame, options)])];
}

// Several are sized and turned together, by the box around all.
const gripsOfAll = (picked: readonly Picked[], box: Frame, options: GripOptions): PlacedGrip[] => [
  ...(picked.some(({ view }) => !isLine(view) && !isLocked(view, 'Width')) ? sidesOf(box, options).map(({ handle, at }): PlacedGrip => ({ grip: { does: 'resize', handle }, at })) : []),
  ...(picked.some(({ view }) => !isLocked(view, 'Rotate')) ? [turning(box, options)] : []),
];

// Beyond a corner, so that nothing is in the way of what is on the four sides.
const turning = (frame: Frame, { tolerance }: GripOptions): PlacedGrip => ({ grip: { does: 'rotate' }, at: corners(frame, 2.6 * tolerance)[1]! });

export const isGrip = (taken: { readonly does: string }): taken is Grip => ['resize', 'rotate', 'adjust', 'end', 'point'].includes(taken.does);

// ---- arrows beside a shape ----

export interface Growth { readonly side: Side; readonly at: Point; readonly from: Point } // `from` on the side of the shape
const OUT: Readonly<Record<Side, Point>> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
export const AWAY = 4.4;                   // times the tolerance

// By which somebody goes on from a shape that is alone selected: a click puts another like it there, with a line to it, and from
// there a line is dragged to what is there already.
export function growthsOf(drawing: VisioDocument, selection: ShapeSelection, { tolerance }: GripOptions): Growth[] {
  const picked = pickedIn(drawing, selection), [first] = picked;
  if (!first || picked.length > 1 || isLine(first.view) || first.path.length > 4 || !layerAllows(first.view, 'Glue')) return [];
  const { x, y, width, height, rotation = 0 } = frameOf(first.view, sizeOf(drawing, first.view.page.contents));
  return (['top', 'right', 'bottom', 'left'] as const).map((side) => {
    const [u, v] = OUT[side], place = (by: number): Point => { const [dx, dy] = turn([u * (width / 2 + by), v * (height / 2 + by)], rotation); return [x + width / 2 + dx, y + height / 2 + dy]; };
    return { side, at: place(AWAY * tolerance), from: place(0) };
  });
}
