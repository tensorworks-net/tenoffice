// What it comes to if something is dragged from here to there: an edit of the document as it is now, and what there is to
// draw beside it. Nothing is remembered from one step to the next but where the others are, for as long as it is the same document,
// so what somebody else does meanwhile is in it.
import type { Edit, Path } from '../../../document/op.ts';
import { pinchOf } from '../../../text/edit/input/touch.ts';
import type { Rect } from '../../../paint/scene.ts';
import { adjust } from '../adjust.ts';
import { HANDLES, around, pinch, resize, resizeFrames, rotate, type Handle, type ResizeOptions } from '../arrange.ts';
import { endsOf, isConnector, nearestSite, sitesOf } from '../connect.ts';
import type { Drawing, Frame } from '../../model.ts';
import { remove } from '../lists.ts';
import { insert, insertConnector, line, setConnectorEnd, type EndPlace, type NewDrawing } from '../insert.ts';
import { everyPlaced, isLocked, listAround, placedIn, type DrawingSelection, type Placed } from '../places.ts';
import { snap, type Axis, type SnapGap, type SnapLine, type SnapOptions } from '../snap.ts';
import { boundsOf, middle, type Point } from '../transform.ts';
import { boxOf, distance, into, type Grip, type GripOptions, type Held } from './grips.ts';
import { minus, moving, others, placesOf, type Place } from './moving.ts';

type DrawingEdit = Edit<DrawingSelection>;

// What somebody draws with, instead of taking what is there.
export type Tool = {
  readonly stays?: boolean;                // for more than one
  readonly isLeft?: boolean;               // what it has made is not selected
} & (
  | { readonly line: Parameters<typeof line>[2] } // its ends hold on to shapes: { preset: 'bentConnector3', arrow: 'end' }
  | { readonly make: (frame: Rect, isClick: boolean) => NewDrawing; readonly size?: Point } // the size that a click gives; an inch
  // Of the way that the hand went, `scribble` in modes/, or, with `clicks`, of the points that were clicked one after the other,
  // `pointByPoint`, until one is the first again, or the last once more, or `finish`.
  | { readonly trace: (way: readonly Point[]) => NewDrawing | undefined; readonly clicks?: boolean }
  // Of all that the pointer goes over, `eraser` in modes/.
  | { readonly erases: (drawing: Drawing) => boolean }
);

export type Taken = Grip
  | { readonly does: 'erase'; readonly paths: readonly Path[]; readonly erases: (drawing: Drawing) => boolean }
  | { readonly does: 'move' }
  | { readonly does: 'select' }            // with a rectangle, besides what is selected already
  | { readonly does: 'draw'; readonly tool: Tool; readonly way: readonly Point[] };

export interface DragOptions<D> extends GripOptions {
  readonly list?: Path;
  readonly others?: readonly Path[];
  readonly places?: () => readonly Place[]; // from `placesOf`, if they are known already
  readonly snap?: SnapOptions;
  readonly begun?: <T>(make: () => T) => T; // what `make` gave the last time, as long as the document and what is selected are the same
  // Where the application does it in its own way; undefined: not this time. Places and distances are those of the pointer.
  readonly move?: (document: D, selection: DrawingSelection, by: Point) => DrawingEdit | undefined;
  readonly duplicate?: (document: D, selection: DrawingSelection, by: Point) => DrawingEdit | undefined;
  readonly insert?: (document: D, drawing: NewDrawing) => DrawingEdit | undefined;
  readonly remove?: (document: D, selection: DrawingSelection) => DrawingEdit | undefined;
}

export interface Dragged {
  readonly edit: DrawingEdit;              // `applyAll` shows the document as it would be
  // All that is selected has been moved, and nothing else follows from that: the document as it would be, which for many is there long
  // before the edit, and how far, in the coordinates of the pointer.
  readonly moved?: { readonly document: unknown; readonly by: Point };
  readonly lines?: readonly SnapLine[];    // what it is aligned with
  readonly gaps?: readonly SnapGap[];      // distances that are the same now
  readonly box?: Rect;                     // the rectangle that selects
  readonly sites?: readonly Point[];       // where a connector can hold on to the shape under the pointer
}

const ANGLE = 15, INCH = 72;
export const toStep = (degrees: number): number => Math.round(degrees / ANGLE) * ANGLE;
const spanned = ([ax, ay]: Point, [bx, by]: Point): Rect => ({ x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx), height: Math.abs(ay - by) });

export function drag<D>(document: D, selection: DrawingSelection, taken: Taken, from: Point, to: Point, held: Held, options: DragOptions<D>): Dragged {
  if (taken.does === 'erase') return { edit: taken.paths.length ? erased(document, { drawings: taken.paths.map((path) => ({ path })) }, options) : { ops: [], selection } };
  if (taken.does === 'draw') return draw(document, selection, taken, from, to, held, options);
  if (taken.does === 'move') return moving(document, selection, minus(to, from), held, options);
  if (taken.does === 'select') return selecting(document, selection, spanned(from, to), options);
  const [first] = placedIn(document, selection, options);
  if (!first) return { edit: { ops: [], selection } };

  const inside = into(options, first.path), [start, end] = [inside(from), inside(to)];
  switch (taken.does) {
    case 'resize': return sizing(document, selection, taken.handle, minus(end, start), held, options);
    case 'rotate': return { edit: turning(document, selection, start, end, held, options) };
    case 'adjust': return { edit: adjust(document, selection, taken.handle, end, options) };
    case 'end': return leading(document, selection, first, taken.side, end, held, options);
    default: return { edit: options.mode?.drag(document, selection, first, taken, start, end, held, options) ?? { ops: [], selection } };
  }
}

// ---- size ----

// Shift keeps the proportions, of a side as well as of a corner.
export const sizedBy = ({ straight, copies }: Held): ResizeOptions => ({ ...(straight && { proportional: true }), ...(copies && { centered: true }) });

function sizing<D>(document: D, selection: DrawingSelection, handle: Handle, by: Point, held: Held, options: DragOptions<D>): Dragged {
  const placed = placedIn(document, selection, options, 'resize'), frames = placed.map(({ frame }) => frame), how = sizedBy(held);
  const result = (to: Point): DrawingEdit => resize(document, selection, handle, to, { ...options, ...how });
  const isTurned = frames.length === 1 && (frames[0]!.rotation ?? 0) % 360 !== 0;
  if (!options.snap || held.free || !frames.length || isTurned) return { edit: result(by) };

  const { path } = placed[0]!, inside = into(options, path), isProportional = how.proportional ?? (handle.length === 2 && placed.some(({ drawing }) => isLocked(drawing, 'aspect')));
  const { by: next, lines, gaps } = snappedSize(frames, handle, by, { ...how, proportional: isProportional }, others(document, selection, options), {
    tolerance: options.tolerance, ...options.snap, boxOf: (frame) => boxOf({ path, frame }, options), back: (to) => minus(inside(to), inside([0, 0])),
  });
  return { edit: result(next), ...(lines && { lines, gaps }) };
}

export interface Sized { readonly by: Point; readonly lines?: readonly SnapLine[]; readonly gaps?: readonly SnapGap[] }

// How far a handle goes if it is dragged by so much and the side that it moves snaps to what is there. `boxOf` and `back` lead to where
// the others are and from there again, if that is another space than the one of the frames.
export function snappedSize(frames: readonly Frame[], handle: Handle, by: Point, how: ResizeOptions, beside: readonly Rect[], { boxOf: seen = boundsOf, back = (to) => to, ...options }: SnapOptions & {
  readonly boxOf?: (frame: Frame) => Rect;
  readonly back?: (by: Point) => Point;
}): Sized {
  const { proportional = false, centered } = how, [x, y] = HANDLES[handle], old = around(frames), next = around(resizeFrames(frames, handle, by, how));
  // The side that moves is the one at the pointer, on whichever side of the other that is by now.
  const share = (sign: number, wide: number, size: number): number[] => (sign && size ? [sign > 0 === wide >= 0 ? 1 : 0] : []);
  const times = centered ? 2 : 1, wide = old.width + x * by[0] * times, high = old.height + y * by[1] * times;
  const near = snap(seen(next), beside, { ...options, edges: { x: share(x, wide, next.width), y: share(y, high, next.height) }, ...(!centered && { sizes: true }) });
  const [dx, dy] = back([near.dx, near.dy]);
  if (!proportional || !old.width || !old.height) return { by: [by[0] + dx, by[1] + dy], lines: near.lines, gaps: near.gaps };
  // In proportion only one of the sides can be where it snaps to: the one that is nearer.
  const across = dx !== 0 && (dy === 0 || Math.abs(dx) <= Math.abs(dy));
  const scale = across ? (next.width + x * dx * times) / old.width : (next.height + y * dy * times) / old.height;
  if (wide < 0 || high < 0) return { by };
  const isOf = ({ axis }: { readonly axis: Axis }): boolean => (axis === 'x') === across;
  return { by: [(x * old.width * (scale - 1)) / times, (y * old.height * (scale - 1)) / times], lines: near.lines.filter(isOf), gaps: near.gaps.filter(isOf) };
}

// ---- two fingers ----

export type Pair = readonly [Point, Point];
const LOOSE = 7, UPRIGHT = 4;              // degrees: before it begins to turn at all, and how near to upright it is upright

export function pinching<D>(document: D, selection: DrawingSelection, from: Pair, to: Pair, options: DragOptions<D>): Dragged {
  const placed = placedIn(document, selection, options, 'move'), [first] = placed;
  if (!first) return { edit: { ops: [], selection } };
  const inside = into(options, first.path), here = ([a, b]: Pair): Pair => [inside(a), inside(b)], by = pinchOf(here(from), here(to));
  const old = placed.length === 1 ? first.frame.rotation ?? 0 : 0, near = Math.round((old + by.degrees) / 90) * 90;
  const degrees = Math.abs(by.degrees) < LOOSE ? 0 : Math.abs(old + by.degrees - near) < UPRIGHT ? near - old : by.degrees;
  return { edit: pinch(document, selection, { ...by, degrees }, options) };
}

// ---- turning ----

function turning<D>(document: D, selection: DrawingSelection, from: Point, to: Point, { straight }: Held, options: DragOptions<D>): DrawingEdit {
  const frames = placedIn(document, selection, options, 'rotate').map(({ frame }) => frame), [first] = frames;
  if (!first) return { ops: [], selection };
  const isOne = frames.length === 1, center = middle(isOne ? first : around(frames)), now = isOne ? first.rotation ?? 0 : 0;
  const by = degreesTo(center, to) - degreesTo(center, from);
  return rotate(document, selection, straight ? toStep(now + by) - now : by, { ...options, together: !isOne });
}
const degreesTo = (from: Point, to: Point): number => { const [x, y] = minus(to, from); return (Math.atan2(y, x) * 180) / Math.PI; };

// ---- lines ----

// The same way from a place, but in steps of an angle.
export function inSteps(from: Point, to: Point): Point {
  const angle = (toStep(degreesTo(from, to)) * Math.PI) / 180, length = distance(from, to);
  return [from[0] + length * Math.cos(angle), from[1] + length * Math.sin(angle)];
}

// The site an end holds on to there, or just the place.
function endAt<D>(document: D, list: Path | undefined, at: Point, { free }: Held, options: DragOptions<D>): EndPlace {
  const site = list && !free ? nearestSite(document, list, at, options.tolerance, options) : undefined;
  return site ? { shape: site.shape, site: site.site } : at;
}

// The sites of the shape that is there, or almost.
function sitesAt<D>(document: D, list: Path | undefined, [x, y]: Point, options: DragOptions<D>): { readonly sites?: readonly Point[] } {
  const { tolerance } = options;
  const under = [...(list ? everyPlaced(document, list, options) : [])].findLast(({ drawing, frame }) => {
    const box = boundsOf(frame);
    return drawing.type !== 'group' && !drawing.hidden && !isConnector(drawing)
      && x >= box.x - tolerance && y >= box.y - tolerance && x <= box.x + box.width + tolerance && y <= box.y + box.height + tolerance;
  });
  return under ? { sites: sitesOf(under.drawing, under.frame, options).map(({ at }) => at) } : {};
}

function leading<D>(document: D, selection: DrawingSelection, { path, frame }: Placed, side: 'start' | 'end', to: Point, held: Held, options: DragOptions<D>): Dragged {
  const list = listAround(document, path), [start, end] = endsOf(frame), at = held.straight ? inSteps(side === 'start' ? end : start, to) : to;
  return { edit: setConnectorEnd(document, selection, side, endAt(document, list, at, held, options), options), ...sitesAt(document, list, at, options) };
}

// ---- new ones ----

const erased = <D>(document: D, all: DrawingSelection, options: DragOptions<D>): DrawingEdit => options.remove?.(document, all) ?? remove(document, all, options);

function draw<D>(document: D, selection: DrawingSelection, { tool, way }: Extract<Taken, { does: 'draw' }>, from: Point, to: Point, held: Held, options: DragOptions<D>): Dragged {
  const { list, tolerance } = options, isClick = distance(from, to) < tolerance / 2, nothing: DrawingEdit = { ops: [], selection };
  const put = (drawing: NewDrawing): DrawingEdit => {
    const edit = options.insert?.(document, drawing) ?? (list ? insert(document, list, [drawing]) : nothing);
    return tool.isLeft ? { ops: edit.ops, selection: { drawings: [] } } : edit;
  };
  if ('line' in tool) {
    const end: Point = isClick ? [from[0] + INCH, from[1] + INCH] : held.straight ? inSteps(from, to) : to;
    if (!list) return { edit: put(line(from, end, tool.line)) };
    return { edit: insertConnector(document, list, endAt(document, list, from, held, options), endAt(document, list, end, held, options), tool.line, options), ...sitesAt(document, list, end, options) };
  }
  if ('trace' in tool) {
    const made = tool.trace(way);
    return { edit: made ? put(made) : nothing };
  }
  if (!('make' in tool)) return { edit: nothing };
  const { make, size: [width, height] = [INCH, INCH] } = tool;
  if (isClick) return { edit: put(make({ x: from[0], y: from[1], width, height }, true)) };
  const near = options.snap && !held.free && !held.straight ? snap({ x: to[0], y: to[1], width: 0, height: 0 }, others(document, { drawings: [] }, options), { tolerance, ...options.snap, edges: { x: [0], y: [0] } }) : undefined;
  const [x, y] = minus(near ? [to[0] + near.dx, to[1] + near.dy] : to, from), longer = Math.max(Math.abs(x), Math.abs(y));
  const by: Point = held.straight ? [x < 0 ? -longer : longer, y < 0 ? -longer : longer] : [x, y], corner = held.copies ? minus(from, by) : from;
  return { edit: put(make(spanned(corner, [from[0] + by[0], from[1] + by[1]]), false)), ...(near && { lines: near.lines }) };
}

// ---- selecting ----

// All that is within the rectangle as a whole.
function selecting<D>(document: D, beside: DrawingSelection, box: Rect, options: DragOptions<D>): Dragged {
  const known = new Set(beside.drawings.map(({ path }) => path.join('/')));
  const found = (options.places?.() ?? placesOf(document, options)).filter(({ path, box: { x, y, width, height } }) =>
    x >= box.x && y >= box.y && x + width <= box.x + box.width && y + height <= box.y + box.height && !known.has(path.join('/')));
  return { edit: { ops: [], selection: { drawings: [...beside.drawings, ...found.map(({ path }) => ({ path }))] } }, box };
}
