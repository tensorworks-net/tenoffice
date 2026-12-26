// Where drawings are: moving, resizing, turning and mirroring them. Distances are those on the page, also for what is in
// groups. `move`, `resize`… are commands; the functions on frames beneath them serve sheets and texts as well, which
// keep the place of a drawing in an anchor.
import type { Drawing, Frame, Group, TableFrame } from '../model.ts';
import { frameInParent } from '../geometry/transform.ts';
import type { Edit, Path } from '../../document/op.ts';
import { union } from '../../paint/bounds.ts';
import type { Rect } from '../../paint/scene.ts';
import { followConnectors } from './connect.ts';
import { Draft } from './draft.ts';
import { drawingAt, isLocked, listAround, placedIn, setFrame, type DrawingOptions, type DrawingSelection, type Placed } from './places.ts';
import type { Pinch } from '../../text/edit/input/touch.ts';
import { around as boxAround, boundsOf, groupsAround, middle, rectOf, tidy, turn, wholeUnits, type Point } from './transform.ts';

// ---- frames ----

export type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

// Which sides a handle moves.
export const HANDLES: Readonly<Record<Handle, readonly [x: -1 | 0 | 1, y: -1 | 0 | 1]>> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};

export interface ResizeOptions {
  readonly proportional?: boolean;
  readonly centered?: boolean;             // the middle stays where it is, instead of the opposite side
}

// The size something gets when a handle is dragged by dx, dy along its own axes. Dragged past the other side it is negative.
function dragged(width: number, height: number, handle: Handle, dx: number, dy: number, { proportional, centered }: ResizeOptions): readonly [number, number] {
  const [x, y] = HANDLES[handle], times = centered ? 2 : 1;
  const wide = width + x * dx * times, high = height + y * dy * times;
  if (!proportional) return [wide, high];
  if (!x) return [height ? (width * Math.abs(high)) / height : width, high];
  if (!y) return [wide, width ? (height * Math.abs(wide)) / width : height];
  // To where the diagonal is nearest to the pointer.
  const scale = (wide * width + high * height) / (width * width + height * height || 1);
  return [width * scale, height * scale];
}

// Resized along its own axes, however it is turned. Dragged past its other side it is mirrored.
export function resizeFrame(frame: Frame, handle: Handle, [dx, dy]: Point, options: ResizeOptions = {}): Frame {
  const { rotation = 0 } = frame, [x, y] = HANDLES[handle];
  const [width, height] = dragged(frame.width, frame.height, handle, ...turn([dx, dy], -rotation), options);
  const shift = turn(options.centered ? [0, 0] : [(x * (width - frame.width)) / 2, (y * (height - frame.height)) / 2], rotation);
  const [centerX, centerY] = middle(frame);
  return {
    ...frame,
    x: centerX + shift[0] - Math.abs(width) / 2, y: centerY + shift[1] - Math.abs(height) / 2, width: Math.abs(width), height: Math.abs(height),
    flipH: !frame.flipH !== !(width < 0), flipV: !frame.flipV !== !(height < 0),
  };
}

// Several, as if they were one group.
export function resizeFrames(frames: readonly Frame[], handle: Handle, by: Point, options: ResizeOptions = {}): Frame[] {
  if (frames.length === 1) return [resizeFrame(frames[0]!, handle, by, options)];
  const inner = around(frames), frame = resizeFrame(inner, handle, by, options);
  return frames.map((each) => frameInParent(each, { inner, frame }));
}

// Turned together, about the middle of them all.
export function rotateFrames(frames: readonly Frame[], degrees: number): Frame[] {
  const inner = around(frames);
  return frames.map((each) => frameInParent(each, { inner, frame: { ...inner, rotation: degrees } }));
}

// Mirrored together.
export function flipFrames(frames: readonly Frame[], direction: 'horizontal' | 'vertical'): Frame[] {
  const inner = around(frames), flip = direction === 'horizontal' ? { flipH: true } : { flipV: true };
  return frames.map((each) => frameInParent(each, { inner, frame: { ...inner, ...flip } }));
}

export const around = (frames: readonly Frame[]): Rect => frames.map(boundsOf).reduce(union);

// ---- commands ----

type Command<A extends readonly unknown[]> = <D>(document: D, selection: DrawingSelection, ...rest: A) => Edit<DrawingSelection>;

export const move: Command<[by: Point, options?: DrawingOptions]> = (document, selection, [dx, dy], options = {}) =>
  rearrange(document, selection, placedIn(document, selection, options, 'move'), (frames) => frames.map((frame) => ({ ...frame, x: frame.x + dx, y: frame.y + dy })), options);

const ARROWS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;

// What the arrow keys do. PowerPoint goes by a twelfth of an inch, and with Ctrl by the least there is.
export const nudge: Command<[direction: keyof typeof ARROWS, options?: DrawingOptions & { readonly step?: number }]> = (document, selection, direction, options = {}) => {
  const [x, y] = ARROWS[direction], { step = 6 } = options;
  return move(document, selection, [x * step, y * step], options);
};

// A corner keeps the proportions of what is locked to them, as pictures are; the middle of a side does not.
export const resize: Command<[handle: Handle, by: Point, options?: DrawingOptions & ResizeOptions]> = (document, selection, handle, by, options = {}) => {
  const placed = placedIn(document, selection, options, 'resize');
  const { proportional = handle.length === 2 && placed.some(({ drawing }) => isLocked(drawing, 'aspect')) } = options;
  return rearrange(document, selection, placed, (frames) => resizeFrames(frames, handle, by, { ...options, proportional }), options);
};

export interface Placement {
  readonly x?: number;                     // of the top left corner before turning
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly rotation?: number;
}

// What is typed into the fields for size and position: the same for each. The other side follows where proportions are locked.
export const place: Command<[to: Placement, options?: DrawingOptions]> = (document, selection, to, options = {}) => {
  const placed = placedIn(document, selection, options), sized = to.width !== undefined || to.height !== undefined;
  return rearrange(document, selection, placed, (frames) => frames.map((frame, i) => {
    const { drawing } = placed[i]!, keep = isLocked(drawing, 'aspect');
    const { width = keep && to.height !== undefined && frame.height ? (frame.width * to.height) / frame.height : frame.width,
      height = keep && to.width !== undefined && frame.width ? (frame.height * to.width) / frame.width : frame.height } = to;
    return {
      ...frame,
      ...(!isLocked(drawing, 'move') && { x: to.x ?? frame.x, y: to.y ?? frame.y }),
      ...(sized && !isLocked(drawing, 'resize') && { width: Math.max(0, width), height: Math.max(0, height) }),
      ...(to.rotation !== undefined && canTurn(drawing) && { rotation: to.rotation }),
    };
  }), options);
};

// Tables, charts and the like stay upright: files have no place for anything else.
const staysUpright = ({ type }: Drawing): boolean => type === 'table' || type === 'chart' || type === 'diagram' || type === 'object';
export const canTurn = (drawing: Drawing): boolean => !isLocked(drawing, 'rotate') && !staysUpright(drawing);

// What two fingers do: sized and turned about a place, all at once, and moved with them. In proportion, for fingers know no other way.
export const pinch: Command<[by: Pinch, options?: DrawingOptions]> = (document, selection, { about: [x, y], by: [dx, dy], scale, degrees }, options = {}) => {
  const placed = placedIn(document, selection, options, 'move');
  return rearrange(document, selection, placed, (frames) => frames.map((frame, i) => {
    const { drawing } = placed[i]!, size = isLocked(drawing, 'resize') ? 1 : scale, angle = canTurn(drawing) ? degrees : 0;
    const [cx, cy] = middle(frame), [u, v] = turn([(cx - x) * size, (cy - y) * size], angle);
    return { ...frame, ...boxAround([x + dx + u, y + dy + v], frame.width * size, frame.height * size), ...(angle && { rotation: (frame.rotation ?? 0) + angle }) };
  }), options);
};

// Each about its own middle, or all together about the middle of them all.
export const rotate: Command<[degrees: number, options?: DrawingOptions & { readonly together?: boolean }]> = (document, selection, degrees, options = {}) =>
  rearrange(document, selection, placedIn(document, selection, options, 'rotate').filter(({ drawing }) => canTurn(drawing)), (frames) =>
    (options.together ? rotateFrames(frames, degrees) : frames.map((frame) => ({ ...frame, rotation: (frame.rotation ?? 0) + degrees }))), options);

// As in a mirror, what is turned too. Several are mirrored together, as one picture.
export const flip: Command<[direction: 'horizontal' | 'vertical', options?: DrawingOptions]> = (document, selection, direction, options = {}) =>
  rearrange(document, selection, placedIn(document, selection, options, 'rotate').filter(({ drawing }) => canTurn(drawing)), (frames) => flipFrames(frames, direction), options);

// ---- giving drawings their new places ----

export function rearrange<D>(document: D, selection: DrawingSelection, placed: readonly Placed[], change: (frames: readonly Frame[]) => readonly Frame[], options: DrawingOptions): Edit<DrawingSelection> {
  if (!placed.length) return { ops: [], selection };
  const draft = new Draft<unknown>(document);
  const frames = change(placed.map(({ frame }) => frame)).map((frame, i) => (staysUpright(placed[i]!.drawing) ? rectOf(frame) : frame));
  for (const [i, { path, frame }] of placed.entries()) {
    setFrame(draft, path, frames[i]!);
    fitTable(draft, path, frames[i]!.width / frame.width, frames[i]!.height / frame.height);
  }
  settle(draft, placed.map(({ path }) => path), options);
  return { ops: draft.ops, selection };
}

// The columns and rows of a table that is resized share the difference.
function fitTable(draft: Draft<unknown>, path: Path, wider: number, higher: number): void {
  const drawing = drawingAt(draft.document, path)!;
  if (drawing.type !== 'table') return;
  const { columns, rows } = (drawing as TableFrame).table;
  if (wider !== 1 && Number.isFinite(wider)) for (const [i, { width }] of columns.entries()) draft.set([...path, 'table', 'columns', i, 'width'], wholeUnits(width * wider));
  if (higher !== 1 && Number.isFinite(higher)) for (const [i, { height }] of rows.entries()) draft.set([...path, 'table', 'rows', i, 'height'], wholeUnits(height * higher));
}

// What follows from drawings having changed their places: groups close around what is in them, connectors stay attached.
export function settle(draft: Draft<unknown>, moved: readonly Path[], options: DrawingOptions): void {
  const close = (path: Path): void => groupsAround(draft.document, path).forEach((group) => refit(draft, group.path, options));
  moved.forEach(close);
  const lists = new Map(moved.map((path) => listAround(draft.document, path)).map((list) => [list.join('/'), list]));
  for (const list of lists.values()) followConnectors(draft, list, moved.filter((path) => list.every((key, i) => key === path[i])), options).forEach(close);
}

// Makes a group as large as what is in it, without moving any of that.
export function refit(draft: Draft<unknown>, path: Path, options: DrawingOptions): void {
  const group = drawingAt(draft.document, path) as Group;
  const frames = group.children.flatMap((child, i) => child.frame ?? options.frameOf?.(child, [...path, 'children', i]) ?? []);
  if (!frames.length || !group.frame) return;
  const inner = tidy(around(frames));
  const outer = groupsAround(draft.document, path).reduce((frame, { group: above }) => frameInParent(frame, above), frameInParent(inner, group));
  setFrame(draft, path, outer);
  draft.patch([...path, 'inner'], inner);
}
