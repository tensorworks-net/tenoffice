// What it comes to if something is dragged from here to there: an edit of the drawing as it is now, and what there is to see beside it.
// Nothing is remembered from one step to the next, so what somebody else does meanwhile is in it.
import { applyAll, chain, type Edit, type Path } from '../../core/document/op.ts';
import { around, type Handle } from '../../core/drawing/edit/arrange.ts';
import { distance, inSteps, snappedSize, toStep, type Dragged as Seen, type Grip, type Held } from '../../core/drawing/edit/pointer/index.ts';
import { snap, type SnapOptions } from '../../core/drawing/edit/snap.ts';
import { boundsOf, middle, type Point } from '../../core/drawing/edit/transform.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { moveShapes, resizeShapes, rotateShapes } from '../edit/arrange.ts';
import { duplicateShapes } from '../edit/clip.ts';
import { isLocked, nothing, pickedIn, selectShapes, viewAt, type ShapeSelection } from '../edit/context.ts';
import { dropPlace, dropShapes, type DropPlace } from '../edit/containers.ts';
import { controlsOf, moveControl } from '../edit/controls.ts';
import { onGuides } from '../edit/edge-guides.ts';
import { endsOf, frameOf } from '../edit/frames.ts';
import type { EndPlace } from '../edit/glue.ts';
import type { NewLine, NewShape } from '../edit/make.ts';
import type { Side } from '../edit/route.ts';
import { deleteShapes, dropMasters, insertShapes, moveEnd, type FromStencil } from '../edit/shapes.ts';
import { moveBend } from '../edit/ways.ts';
import type { VisioDocument } from '../model.ts';
import { layerAllows, sizeOf } from '../resolve/pages.ts';
import { endAt, holdableAt, standingOn, type Holdable } from './places.ts';

export type { Held };
type ShapeEdit = Edit<ShapeSelection>;

// What somebody draws with, instead of taking what is there.
export type ChartTool = { readonly stays?: boolean } & (
  | { readonly line: Omit<NewLine, 'from' | 'to'> } // its ends hold on to shapes
  // `size`: what a click gives. `writes`: one goes on to write in it.
  | { readonly make: (box: Rect, isClick: boolean) => NewShape; readonly size?: Point; readonly writes?: boolean }
  | { readonly drop: Omit<FromStencil, 'at'> } // a master, that goes along with the pointer until it is put down
  | { readonly trace: (way: readonly Point[]) => NewShape | undefined }
  | { readonly erases: true }
);

export type Taken = Grip
  | { readonly does: 'move' }
  | { readonly does: 'select' }            // with a rectangle, besides what is selected already
  | { readonly does: 'grow'; readonly side: Side }
  | { readonly does: 'erase'; readonly paths: readonly Path[] }
  | { readonly does: 'draw'; readonly tool: ChartTool; readonly way: readonly Point[] };

export interface DragOptions {
  readonly page: Path;
  readonly tolerance: number;
  readonly snap?: SnapOptions | undefined;
  readonly presets?: Presets | undefined;
  readonly line: Omit<NewLine, 'from' | 'to'>; // what grows out of a shape
}

export interface Dragged extends Pick<Seen, 'lines' | 'gaps' | 'box' | 'sites'> {
  readonly edit: ShapeEdit;                // `applyAll` shows the drawing as it would be
  readonly target?: Holdable;              // the shape that an end would hold on to
  readonly into?: DropPlace;               // the container that shapes would be in
}

const INCH = 72, minus = ([ax, ay]: Point, [bx, by]: Point): Point => [ax - bx, ay - by];
export const spanned = ([ax, ay]: Point, [bx, by]: Point): Rect => ({ x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx), height: Math.abs(ay - by) });

export function drag(drawing: VisioDocument, selection: ShapeSelection, taken: Taken, from: Point, to: Point, held: Held, options: DragOptions): Dragged {
  switch (taken.does) {
    case 'move': return moving(drawing, selection, from, to, held, options);
    case 'select': return selecting(drawing, selection, spanned(from, to), options);
    case 'resize': return sizing(drawing, selection, taken.handle, minus(to, from), held, options);
    case 'rotate': return { edit: turning(drawing, selection, from, to, held) };
    case 'draw': return drawn(drawing, selection, taken, from, to, held, options);
    case 'erase': return { edit: taken.paths.length ? deleteShapes(drawing, selectShapes(...taken.paths)) : nothing(selection) };
    case 'grow': return growing(drawing, selection, taken.side, from, to, held, options);
  }
  const [first] = pickedIn(drawing, selection);
  if (!first) return { edit: nothing(selection) };
  const { path, view } = first, size = sizeOf(drawing, view.page.contents);
  switch (taken.does) {
    case 'adjust': { const handle = controlsOf(view, size)[taken.handle]; return { edit: handle ? moveControl(drawing, path, handle.key, to) : nothing(selection) }; }
    case 'point': return { edit: moveBend(drawing, path, taken.place.node, to) };
    case 'end': {
      const isStart = taken.side === 'start', other = endsOf(view, size)[isStart ? 1 : 0], place = held.straight ? inSteps(other, to) : to, { end, ...seen } = holding(drawing, place, held, options, view.id);
      return { edit: moveEnd(drawing, path, isStart ? 'Begin' : 'End', end), ...seen };
    }
    default: return { edit: nothing(selection) };
  }
}

// What an end holds on to there.
function holding(drawing: VisioDocument, at: Point, { free }: Held, { page, tolerance }: DragOptions, except?: string): { readonly end: EndPlace } & Pick<Dragged, 'sites' | 'target'> {
  const target = free ? undefined : holdableAt(drawing, page, at, tolerance, except);
  return target ? { end: endAt(target, at, 2 * tolerance), target, sites: target.sites.map((site) => site.at) } : { end: at };
}

// ---- moving ----

const besides = (drawing: VisioDocument, { shapes }: ShapeSelection, page: Path): Rect[] => {
  const own = new Set(shapes.map(({ path }) => path.slice(0, 4).join('/')));
  return standingOn(drawing, page).filter(({ path, isLine, view }) => !isLine && !own.has(path.join('/')) && layerAllows(view, 'Snap')).map(({ box }) => box);
};

function moving(drawing: VisioDocument, selection: ShapeSelection, from: Point, to: Point, { straight, copies, free }: Held, options: DragOptions): Dragged {
  const picked = pickedIn(drawing, selection).filter(({ view }) => !(isLocked(view, 'MoveX') && isLocked(view, 'MoveY'))), [first] = picked;
  if (!first) return { edit: nothing(selection) };
  const size = sizeOf(drawing, first.view.page.contents), box = around(picked.map(({ view }) => frameOf(view, size))), by = minus(to, from), isAcross = Math.abs(by[0]) >= Math.abs(by[1]), every = [0, 0.5, 1];
  let [x, y]: Point = straight ? (isAcross ? [by[0], 0] : [0, by[1]]) : by;
  const near = options.snap && !free ? snap({ ...box, x: box.x + x, y: box.y + y }, [...besides(drawing, selection, options.page), ...(copies ? [box] : [])], {
    tolerance: options.tolerance, ...options.snap, ...(straight && { edges: isAcross ? { x: every, y: [] } : { x: [], y: every } }),
  }) : undefined;
  if (near) [x, y] = [x + near.dx, y + near.dy];
  const seen = near && { lines: near.lines, gaps: near.gaps }, into = dropPlace(drawing, selection, [x, y], to);
  if (copies) return { ...putDown(drawing, duplicateShapes(drawing, selection, [x, y]), to), ...seen };
  const edit = dropShapes(drawing, selection, [x, y], to);
  return { edit: near && options.snap?.guides?.length ? onGuides(drawing, edit, near.lines) : edit, ...seen, ...(into && { into }) };
}

// What is new is in whatever it is put down in.
function putDown(drawing: VisioDocument, edit: ShapeEdit, at: Point): Pick<Dragged, 'edit' | 'into'> {
  if (!edit.ops.length) return { edit };
  let into: DropPlace | undefined;
  const all = chain<VisioDocument, ShapeSelection>(drawing, edit.selection, () => edit, (now, selection) => { into = dropPlace(now, selection, [0, 0], at); return into ? dropShapes(now, selection, [0, 0], at) : { ops: [], selection }; });
  return { edit: all, ...(into && { into }) };
}

function selecting(drawing: VisioDocument, selection: ShapeSelection, box: Rect, { page }: DragOptions): Dragged {
  const isInside = (one: Rect): boolean => one.x >= box.x && one.y >= box.y && one.x + one.width <= box.x + box.width && one.y + one.height <= box.y + box.height;
  const already = new Set(selection.shapes.map(({ path }) => path.join('/'))), more = standingOn(drawing, page).filter((one) => isInside(one.box) && !isLocked(one.view, 'Select') && !already.has(one.path.join('/')));
  return { edit: { ops: [], selection: { shapes: [...selection.shapes, ...more.map(({ path }) => ({ path }))] } }, box };
}

// ---- size and angle ----

function sizing(drawing: VisioDocument, selection: ShapeSelection, handle: Handle, by: Point, { straight, copies, free }: Held, options: DragOptions): Dragged {
  const picked = pickedIn(drawing, selection), frames = picked.map(({ view }) => frameOf(view, sizeOf(drawing, view.page.contents))), how = { proportional: straight || (handle.length === 2 && picked.some(({ view }) => isLocked(view, 'Aspect'))), ...(copies && { centered: true }) };
  const isTurned = frames.length === 1 && (frames[0]!.rotation ?? 0) % 360 !== 0;
  if (!options.snap || free || !frames.length || isTurned) return { edit: resizeShapes(drawing, selection, handle, by, how) };
  const { by: next, lines, gaps } = snappedSize(frames, handle, by, how, besides(drawing, selection, options.page), { tolerance: options.tolerance, ...options.snap });
  return { edit: resizeShapes(drawing, selection, handle, next, how), ...(lines && { lines }), ...(gaps && { gaps }) };
}

function turning(drawing: VisioDocument, selection: ShapeSelection, from: Point, to: Point, { straight }: Held): ShapeEdit {
  const picked = pickedIn(drawing, selection), frames = picked.map(({ view }) => frameOf(view, sizeOf(drawing, view.page.contents))), [first] = frames;
  if (!first) return nothing(selection);
  const center = middle(frames.length === 1 ? first : around(frames)), now = frames.length === 1 ? first.rotation ?? 0 : 0, angle = (at: Point): number => { const [x, y] = minus(at, center); return (Math.atan2(y, x) * 180) / Math.PI; };
  const by = angle(to) - angle(from), near = Math.round((now + by) / 90) * 90;
  return rotateShapes(drawing, selection, straight ? toStep(now + by) - now : Math.abs(now + by - near) < 2 ? near - now : by); // upright again without aiming
}

// ---- new ones ----

function drawn(drawing: VisioDocument, selection: ShapeSelection, { tool, way }: Extract<Taken, { does: 'draw' }>, from: Point, to: Point, held: Held, options: DragOptions): Dragged {
  const { page, tolerance, presets } = options, isClick = distance(from, to) < tolerance / 2, put = (one: NewShape | NewLine): ShapeEdit => insertShapes(drawing, page, [one], presets && { presets });
  if ('line' in tool) {
    const goal: Point = isClick ? [from[0] + 1.5 * INCH, from[1]] : held.straight ? inSteps(from, to) : to, { end: start } = holding(drawing, from, held, options), { end, ...seen } = holding(drawing, goal, held, options, typeof start === 'object' && 'shape' in start && isClick ? start.shape : undefined);
    return { edit: put({ ...tool.line, from: start, to: end }), ...seen };
  }
  if ('trace' in tool) { const made = tool.trace(way); return { edit: made ? put(made) : nothing(selection) }; }
  if ('drop' in tool) {
    const near = options.snap && !held.free ? snapped(drawing, to, tool.drop, options) : undefined;
    return { ...putDown(drawing, dropMasters(drawing, page, [{ ...tool.drop, at: near ? [to[0] + near.dx, to[1] + near.dy] : to }]), to), ...(near && { lines: near.lines, gaps: near.gaps }) };
  }
  if (!('make' in tool)) return { edit: nothing(selection) };
  const { make, size: [width, height] = [1.5 * INCH, INCH] } = tool;
  if (isClick) return putDown(drawing, put(make({ x: from[0] - width / 2, y: from[1] - height / 2, width, height }, true)), from);
  const near = options.snap && !held.free && !held.straight ? snap({ x: to[0], y: to[1], width: 0, height: 0 }, besides(drawing, { shapes: [] }, page), { tolerance, ...options.snap, edges: { x: [0], y: [0] } }) : undefined;
  const [x, y] = minus(near ? [to[0] + near.dx, to[1] + near.dy] : to, from), longer = Math.max(Math.abs(x), Math.abs(y));
  const by: Point = held.straight ? [x < 0 ? -longer : longer, y < 0 ? -longer : longer] : [x, y], corner = held.copies ? minus(from, by) : from;
  const box = spanned(corner, [from[0] + by[0], from[1] + by[1]]);
  const placed = putDown(drawing, put(make(box, false)), [box.x + box.width / 2, box.y + box.height / 2]);
  return { ...placed, ...(near && { lines: near.lines, ...(options.snap?.guides?.length && { edit: onGuides(drawing, placed.edit, near.lines) }) }) };
}

// A shape that is put down is aligned with others by its middle.
const snapped = (drawing: VisioDocument, [x, y]: Point, { width = 0, height = 0 }: Omit<FromStencil, 'at'>, { page, tolerance, snap: to }: DragOptions) =>
  snap({ x: x - width / 2, y: y - height / 2, width, height }, besides(drawing, { shapes: [] }, page), { tolerance, ...to, ...(width ? {} : { edges: { x: [0], y: [0] } }) });

// ---- going on from a shape ----

const GAP = 0.75 * INCH;
const BESIDE: Readonly<Record<Side, Point>> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

function growing(drawing: VisioDocument, selection: ShapeSelection, side: Side, from: Point, to: Point, held: Held, options: DragOptions): Dragged {
  const [first] = pickedIn(drawing, selection), { page, tolerance, line } = options;
  if (!first || !layerAllows(first.view, 'Glue')) return { edit: nothing(selection) };
  if (distance(from, to) >= tolerance) {
    const { end, ...seen } = holding(drawing, held.straight ? inSteps(from, to) : to, held, options, first.shape.id);
    return { edit: insertShapes(drawing, page, [{ ...line, from: { shape: first.shape.id }, to: end }]), ...seen };
  }
  // To the shape that is next there, if there is one; or else another like this
  const frame = frameOf(first.view, sizeOf(drawing, first.view.page.contents)), box = boundsOf(frame), [u, v] = BESIDE[side], next = nextTo(drawing, page, box, side, first.path);
  if (next !== undefined) return { edit: insertShapes(drawing, page, [{ ...line, from: { shape: first.shape.id }, to: { shape: next } }]) };
  const copied = duplicateShapes(drawing, selection, [u * (box.width + GAP), v * (box.height + GAP)]);
  return { edit: { ...joined(drawing, copied, first.shape.id, line, page), selection: copied.selection } };
}

function joined(drawing: VisioDocument, copied: ShapeEdit, from: string, line: DragOptions['line'], page: Path): ShapeEdit {
  const after = applyAll(drawing, copied.ops), path = copied.selection.shapes[0]?.path, view = path && viewAt(after, path);
  return view ? { ops: [...copied.ops, ...insertShapes(after, page, [{ ...line, from: { shape: from }, to: { shape: view.id } }]).ops], selection: copied.selection } : copied;
}

// The nearest shape on that side that a straight line leads to, if it is not far.
function nextTo(drawing: VisioDocument, page: Path, box: Rect, side: Side, own: Path): string | undefined {
  const isAcross = side === 'left' || side === 'right', sign = side === 'left' || side === 'top' ? -1 : 1;
  let best = 2 * GAP, found: string | undefined;
  for (const { box: other, isLine, path, view } of standingOn(drawing, page)) {
    if (isLine || path.join('/') === own.join('/') || !layerAllows(view, 'Glue')) continue;
    const overlaps = isAcross ? other.y < box.y + box.height && box.y < other.y + other.height : other.x < box.x + box.width && box.x < other.x + other.width;
    const gap = isAcross ? (sign > 0 ? other.x - box.x - box.width : box.x - other.x - other.width) : sign > 0 ? other.y - box.y - box.height : box.y - other.y - other.height;
    if (overlaps && gap >= 0 && gap < best) { best = gap; found = view.id; }
  }
  return found;
}
