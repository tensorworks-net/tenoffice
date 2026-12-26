// What selected drawings can be taken by: the handles for their size, the one for turning them, the yellow ones of their
// shape, the ends of a connector. While somebody edits a drawing itself, the points of its outline or the crop of a
// picture, a `Mode` says what there is instead. What is drawn is what can be taken.
import type { Edit, Path } from '../../../document/op.ts';
import { transformRect } from '../../../paint/bounds.ts';
import type { ChartPart } from '../../../chart/edit/context.ts';
import { invertMatrix, transformPoint, type Matrix, type Rect } from '../../../paint/scene.ts';
import { frameMatrix } from '../../geometry/transform.ts';
import type { Frame } from '../../model.ts';
import { handlesOf } from '../adjust.ts';
import { around, canTurn, HANDLES, type Handle } from '../arrange.ts';
import { endsOf, isConnector } from '../connect.ts';
import { isLocked, placedIn, type DrawingOptions, type DrawingSelection, type Placed } from '../places.ts';
import type { NodePlace } from '../points.ts';
import { boundsOf, groupsAround, turn, type Point } from '../transform.ts';

export type Grip =
  | { readonly does: 'resize' | 'crop'; readonly handle: Handle }
  | { readonly does: 'pan' }               // the picture behind its frame
  | { readonly does: 'rotate' }
  | { readonly does: 'adjust'; readonly handle: number }
  | { readonly does: 'end'; readonly side: 'start' | 'end' }
  // `side`: the control point of the curve there. `share`: a new point, so far between this one and the next.
  | { readonly does: 'part'; readonly part: ChartPart; readonly handle?: Handle } // of a chart, moved, or sized by a handle
  | { readonly does: 'point'; readonly place: NodePlace; readonly side?: 'in' | 'out'; readonly share?: number };

export interface PlacedGrip {
  readonly grip: Grip;
  readonly at: Point;
  readonly from?: Point;                   // what a line leads to it from: the box to the handle for turning, a point to its control points
  readonly isHeld?: boolean;               // an end that holds on to a shape, the point that was taken last
}
export interface Outline {
  readonly corners: readonly Point[];      // from the top left clockwise, as the drawing sees them
  readonly isGroup?: boolean;              // the group, or the chart, around what is selected, which is not selected itself
}
export interface Grips {
  readonly outlines: readonly Outline[];
  readonly grips: readonly PlacedGrip[];
}

// What is held while dragging, by what it is for.
export interface Held {
  readonly straight?: boolean;             // Shift: along one axis, in proportion, in steps of an angle
  readonly copies?: boolean;               // Ctrl: a copy is moved; a size changes about the middle
  readonly free?: boolean;                 // Alt: nothing snaps
}

export interface GripOptions extends DrawingOptions {
  readonly matrix?: (path: Path) => Matrix | undefined; // from the space that the frame of a drawing is in to that of the pointer. None: the same
  readonly tolerance: number;              // how near is on something
  readonly mode?: Mode;
}

// What of a drawing is edited besides its frame. See modes/, which is loaded when somebody does that.
export interface Mode {
  // Undefined: not in this drawing. Places are those of its frame.
  readonly grips: (placed: Placed, options: GripOptions) => readonly PlacedGrip[] | undefined;
  readonly gripAt?: (placed: Placed, at: Point, options: GripOptions) => Grip | undefined; // where no grip is
  readonly outline?: (placed: Placed, options: GripOptions) => Rect | undefined; // around what is selected in the drawing, in its own coordinates
  readonly taken?: (grip: Grip | undefined, placed: Placed) => void; // undefined: the drawing itself
  readonly drag: <D>(document: D, selection: DrawingSelection, placed: Placed, grip: Grip, from: Point, to: Point, held: Held, options: GripOptions) => Edit<DrawingSelection>;
}

// ---- from one space to the other ----

type Spaces = Pick<GripOptions, 'matrix'>;
const same = (point: Point): Point => point;
export function outOf({ matrix }: Spaces, path: Path): (point: Point) => Point {
  const own = matrix?.(path);
  return own ? (point) => transformPoint(own, ...point) : same;
}
export function into({ matrix }: Spaces, path: Path): (point: Point) => Point {
  const own = matrix?.(path), back = own && invertMatrix(own);
  return back ? (point) => transformPoint(back, ...point) : same;
}
// The box around a frame, where the pointer is.
export function boxOf({ path, frame }: Pick<Placed, 'path' | 'frame'>, { matrix }: Spaces): Rect {
  const own = matrix?.(path), box = boundsOf(frame);
  return own ? transformRect(own, box) : box;
}
// Drawings can only be sized and turned as one if their frames are in one space.
const areTogether = (placed: readonly Placed[], { matrix }: Spaces): boolean => {
  const all = matrix ? placed.map(({ path }) => matrix(path)?.join()) : [];
  return all.every((one) => one === all[0]);
};

// ---- what there is ----

const LONG = 4;                            // times the tolerance: shorter sides have no handle in their middle, and so far off is the one for turning

export function gripsOf(document: unknown, selection: DrawingSelection, options: GripOptions): Grips {
  const placed = placedIn(document, selection, options), [first] = placed, groups = first ? groupsAround(document, first.path) : [];
  const outer = placedIn(document, { drawings: groups.map(({ path }) => ({ path })) }, options);
  const inner = first && placed.length === 1 ? options.mode?.outline?.(first, options) : undefined;
  return {
    outlines: [
      ...outer.map((group) => ({ corners: cornersOf(group, options), isGroup: true })),
      ...placed.filter(({ drawing }) => !isConnector(drawing)).map((one) => ({ corners: cornersOf(one, options), ...(inner && { isGroup: true }) })),
      ...(first && inner ? [{ corners: cornersOf(first, options, inner) }] : []),
    ],
    grips: !first ? [] : placed.length === 1 ? gripsOfOne(first, options) : areTogether(placed, options) ? gripsOfAll(placed, options) : [],
  };
}

// Of a drawing, or of a box in it.
function cornersOf({ path, frame }: Placed, options: GripOptions, box: Rect = { x: 0, y: 0, width: frame.width, height: frame.height }): Point[] {
  const { flipH: _, flipV: __, ...upright } = frame, { x, y, width, height } = box, matrix = frameMatrix(upright), out = outOf(options, path);
  return ([[0, 0], [width, 0], [width, height], [0, height]] as const).map(([dx, dy]) => out(transformPoint(matrix, x + dx, y + dy)));
}

function gripsOfOne(placed: Placed, options: GripOptions): readonly PlacedGrip[] {
  const { drawing, frame, path } = placed, out = outOf(options, path), isFree = (lock: string): boolean => !isLocked(drawing, lock);
  const own = options.mode?.grips(placed, options);
  if (own) return own.map(({ at, from, ...more }) => ({ ...more, at: out(at), ...(from && { from: out(from) }) }));
  if (isConnector(drawing)) {
    const [start, end] = endsOf(frame), grip = (side: 'start' | 'end', at: Point): PlacedGrip => ({ grip: { does: 'end', side }, at: out(at), ...(drawing.connector[side] && { isHeld: true }) });
    return isFree('points') ? [grip('start', start), grip('end', end)] : [];
  }
  return [
    ...(isFree('adjust') ? handlesOf(drawing, frame, options).map((at, handle): PlacedGrip => ({ grip: { does: 'adjust', handle }, at: out(at) })) : []),
    ...(isFree('resize') ? sidesOf(frame, options).map(({ handle, at }): PlacedGrip => ({ grip: { does: 'resize', handle }, at: out(at) })) : []),
    ...(canTurn(drawing) ? [turning(frame, out, options)] : []),
  ];
}

// Several are sized and turned together, by the box around all.
function gripsOfAll(placed: readonly Placed[], options: GripOptions): PlacedGrip[] {
  const box = around(placed.map(({ frame }) => frame)), out = outOf(options, placed[0]!.path);
  return [
    ...(placed.some(({ drawing }) => !isLocked(drawing, 'resize')) ? sidesOf(box, options).map(({ handle, at }): PlacedGrip => ({ grip: { does: 'resize', handle }, at: out(at) })) : []),
    ...(placed.some(({ drawing }) => canTurn(drawing)) ? [turning(box, out, options)] : []),
  ];
}

// From the middle of a frame, 1 to its sides.
function inFrame({ x, y, width, height, rotation = 0 }: Frame, [u, v]: Point): Point {
  const [dx, dy] = turn([(u * width) / 2, (v * height) / 2], rotation);
  return [x + width / 2 + dx, y + height / 2 + dy];
}

// Where the sides and corners of a frame are. The corners come first.
export function sidesOf(frame: Frame, { tolerance }: Pick<GripOptions, 'tolerance'>): { readonly handle: Handle; readonly at: Point }[] {
  const isLong = (length: number): boolean => length >= LONG * tolerance, handles = Object.keys(HANDLES) as Handle[];
  return handles.sort((a, b) => b.length - a.length)
    .filter((handle) => handle.length === 2 || isLong(HANDLES[handle][0] ? frame.height : frame.width))
    .map((handle) => ({ handle, at: inFrame(frame, HANDLES[handle]) }));
}

function turning(frame: Frame, out: (point: Point) => Point, { tolerance }: GripOptions): PlacedGrip {
  const [dx, dy] = turn([0, -LONG * tolerance], frame.rotation ?? 0), [x, y] = inFrame(frame, [0, -1]);
  return { grip: { does: 'rotate' }, at: out([x + dx, y + dy]), from: out([x, y]) };
}

// ---- which one ----

export const distance = ([ax, ay]: Point, [bx, by]: Point): number => Math.hypot(ax - bx, ay - by);

// The nearest within reach. The handles of something small reach less far into it, or it could not be moved any more.
export function gripAt({ outlines, grips }: Grips, at: Point, tolerance: number): Grip | undefined {
  const own = outlines.find(({ isGroup, corners }) => !isGroup && isWithin(corners, at)), [a, b, c] = own?.corners ?? [];
  const inside = own ? Math.min(tolerance, distance(a!, b!) / LONG, distance(b!, c!) / LONG) : tolerance;
  let found: Grip | undefined, best = Infinity;
  for (const { grip, at: place } of grips) {
    const away = distance(place, at);
    if (away > (grip.does === 'resize' || grip.does === 'part' ? inside : tolerance) || away >= best) continue;
    best = away;
    found = grip;
  }
  return found;
}

// Whether a point is between the sides of a box, however that is turned.
function isWithin(corners: readonly Point[], [x, y]: Point): boolean {
  const sides = corners.map(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length]!;
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  });
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
}

// ---- the cursor ----

const ARROWS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;
const CURSORS = { pan: 'move', rotate: 'grab', adjust: 'default', end: 'crosshair', point: 'crosshair' } as const;

// For CSS. The arrows of a drawing that is turned are turned with it.
export function cursorOf(grip: Grip, { outlines }: Grips): string {
  if (grip.does !== 'resize' && grip.does !== 'crop' && grip.does !== 'part') return CURSORS[grip.does];
  if (!grip.handle) return 'default';
  const own = outlines.filter(({ isGroup }) => !isGroup), [from, to] = own.length === 1 ? own[0]!.corners : [[0, 0], [1, 0]] as const, [x, y] = HANDLES[grip.handle];
  const angle = Math.atan2(to![1] - from![1], to![0] - from![0]) + Math.atan2(y, x);
  return ARROWS[((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4]!;
}
