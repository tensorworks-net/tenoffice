// What a pointer does with drawings, for who has none or cannot see where it is: choosing one after the other, sizing them, and moving
// in steps what can be dragged on them, the yellow handles, the points of a freeform and the ends of a connector. `nudge` moves a
// drawing, `rotate` turns it, `crop` takes a handle and a distance: those need nothing more.
import { get, samePath, type Edit, type Path } from '../../document/op.ts';
import { adjust, handlesOf } from './adjust.ts';
import { rearrange, resizeFrame, type Handle } from './arrange.ts';
import { endsOf, isConnector, sitesOf, type SitePlace } from './connect.ts';
import { setConnectorEnd } from './insert.ts';
import { drawingAt, everyPlaced, isLocked, listAround, placedIn, selectedIn, slotOf, type DrawingOptions, type DrawingSelection } from './places.ts';
import { editPoints, movePoint, type Contour, type NodePlace } from './points.ts';
import { groupsAround, turn, type Point } from './transform.ts';

export type Arrow = 'left' | 'right' | 'up' | 'down';
export interface StepOptions extends DrawingOptions {
  readonly step?: number;                  // points: 6, as PowerPoint has it, unless something else is said
}

const ARROWS: Readonly<Record<Arrow, Point>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }, STEP = 6;
const stepOf = (direction: Arrow, { step = STEP }: StepOptions): Point => { const [x, y] = ARROWS[direction]; return [x * step, y * step]; };
const isTurned = ({ flipH, flipV }: { readonly flipH?: boolean; readonly flipV?: boolean }): Point => [flipH ? -1 : 1, flipV ? -1 : 1];

// The one after another in a list, or before it, and around at its ends. Without another, the first, or the last.
const beside = <T>(all: readonly T[], at: number, back: boolean): T | undefined => all.at(at < 0 ? (back ? -1 : 0) : (at + (back ? -1 : 1)) % all.length);

// ---- choosing ----

// The drawings of a slide, a sheet or a group that can be selected, in their order, which is that in which they are read aloud too.
export function drawingsIn(document: unknown, list: Path): Path[] {
  const items = get(document, list);
  return !Array.isArray(items) ? [] : items.flatMap((item: object, i) => {
    const path = [...list, i, ...('drawing' in item ? ['drawing'] : [])], drawing = drawingAt(document, path); // a sheet's are in what holds them
    return drawing && !drawing.hidden && !isLocked(drawing, 'select') ? [path] : [];
  });
}

// Where Tab goes from what is selected, and Shift+Tab back: to the next in the same group, or of `all`, which has to be said where
// drawings are in a text and not in a list.
export function nextDrawing(document: unknown, selection: DrawingSelection | undefined, all?: readonly Path[], back = false): DrawingSelection | undefined {
  const selected = selection ? selectedIn(document, selection) : [], path = selected.at(back ? 0 : -1)?.path;
  const list = path && slotOf(path)?.list, others = list && (!all || groupsAround(document, path).length) ? drawingsIn(document, list) : all ?? [];
  const next = beside(others, path ? others.findIndex((other) => samePath(other, path)) : -1, back);
  return next && { drawings: [{ path: next }] };
}

// Into a group, to the first drawing in it, as Enter does. Undefined: there is none to go into.
export function enterGroup(document: unknown, selection: DrawingSelection): DrawingSelection | undefined {
  const [first] = selectedIn(document, selection), [path] = first?.drawing.type === 'group' ? drawingsIn(document, [...first.path, 'children']) : [];
  return path && { drawings: [{ path }] };
}

// Out of it again, with Escape: the group is selected then.
export function leaveGroup(document: unknown, selection: DrawingSelection): DrawingSelection | undefined {
  const [first] = selectedIn(document, selection), group = first && groupsAround(document, first.path)[0];
  return group && { drawings: [{ path: group.path }] };
}

// ---- in steps ----

const GROWS: Readonly<Record<Arrow, readonly [handle: Handle, by: 1 | -1]>> = { left: ['e', -1], right: ['e', 1], up: ['s', 1], down: ['s', -1] };

// Shift and the arrows: wider to the right and narrower to the left, higher up and lower down, each in its own directions if it is
// turned. The upper left corner stays.
export function stretch<D>(document: D, selection: DrawingSelection, direction: Arrow, options: StepOptions = {}): Edit<DrawingSelection> {
  const [handle, by] = GROWS[direction], size = by * (options.step ?? STEP), placed = placedIn(document, selection, options, 'resize');
  return rearrange(document, selection, placed, (frames) => frames.map((frame, i) =>
    resizeFrame(frame, handle, turn(handle === 'e' ? [size, 0] : [0, size], frame.rotation ?? 0), { proportional: isLocked(placed[i]!.drawing, 'aspect') })), options);
}

// A yellow handle, by its number in `handlesOf`.
export function stepHandle<D>(document: D, selection: DrawingSelection, handle: number, direction: Arrow, options: StepOptions = {}): Edit<DrawingSelection> {
  const [placed] = placedIn(document, selection, options, 'adjust'), at = placed && handlesOf(placed.drawing, placed.frame, options)[handle], [dx, dy] = stepOf(direction, options);
  return at ? adjust(document, selection, handle, [at[0] + dx, at[1] + dy], options) : { ops: [], selection };
}

// The points of a shape one after the other, for `movePoint` and all else that takes one.
export function nextPoint(contours: readonly Contour[], place: NodePlace | undefined, back = false): NodePlace | undefined {
  const all = contours.flatMap(({ nodes }, contour) => nodes.map((_, node) => ({ contour, node })));
  return beside(all, place ? all.findIndex(({ contour, node }) => contour === place.contour && node === place.node) : -1, back);
}

// Moves one of them as it is seen on the page, however the shape is turned.
export function stepPoint<D>(document: D, selection: DrawingSelection, place: NodePlace, direction: Arrow, options: StepOptions = {}): Edit<DrawingSelection> {
  const [placed] = placedIn(document, selection, options, 'points');
  if (!placed) return { ops: [], selection };
  const [x, y] = turn(stepOf(direction, options), -(placed.frame.rotation ?? 0)), [across, down] = isTurned(placed.frame);
  return editPoints(document, selection, (contours) => {
    const at = contours[place.contour]?.nodes[place.node]?.at;
    return at ? movePoint(place, [at[0] + x * across, at[1] + y * down])(contours) : contours;
  }, options);
}

// ---- connectors ----

// Moves an end of a connector, which lets go of the shape it was at.
export function stepEnd<D>(document: D, selection: DrawingSelection, side: 'start' | 'end', direction: Arrow, options: StepOptions = {}): Edit<DrawingSelection> {
  const [placed] = placedIn(document, selection, options, 'points');
  if (!placed || !isConnector(placed.drawing)) return { ops: [], selection };
  const [x, y] = endsOf(placed.frame)[side === 'start' ? 0 : 1], [dx, dy] = stepOf(direction, options);
  return setConnectorEnd(document, selection, side, [x + dx, y + dy], options);
}

// Glues an end to the next place where the shape that it is at can take it, or on another shape: there, to the place nearest to where
// it is now. One that is free goes to the first shape.
export function glueNext<D>(document: D, selection: DrawingSelection, side: 'start' | 'end', to: 'site' | 'shape', back = false, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const [placed] = placedIn(document, selection, options, 'points'), nothing = { ops: [], selection };
  if (!placed || !isConnector(placed.drawing)) return nothing;
  const shapes = [...everyPlaced(document, listAround(document, placed.path), options)].flatMap(({ drawing, frame }) => {
    const sites = drawing.type === 'group' || drawing.hidden || isConnector(drawing) ? [] : sitesOf(drawing, frame, options);
    return sites.length ? [{ shape: drawing.id, sites }] : [];
  });
  const glue = placed.drawing.connector[side], at = glue ? shapes.findIndex(({ shape }) => shape === glue.shape) : -1, own = shapes[at];
  if (to === 'site' && own) {
    const site = (glue!.site + (back ? -1 : 1) + own.sites.length) % own.sites.length;
    return setConnectorEnd(document, selection, side, { shape: own.shape, site }, options);
  }
  const next = beside(shapes, at, back), [x, y] = endsOf(placed.frame)[side === 'start' ? 0 : 1];
  if (!next) return nothing;
  const away = next.sites.map(({ at: [left, top] }) => Math.hypot(left - x, top - y)), place: SitePlace = { shape: next.shape, site: away.indexOf(Math.min(...away)) };
  return setConnectorEnd(document, selection, side, place, options);
}
