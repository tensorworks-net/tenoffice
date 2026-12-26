// Drawings that are dragged somewhere else. What does not change on the way is found out at the beginning: with a thousand of them
// there is no time for it in every frame, nor for the edit, which nobody needs before they are let go of.
import { apply, get, type Op, type Path } from '../../../document/op.ts';
import { union } from '../../../paint/bounds.ts';
import type { Rect } from '../../../paint/scene.ts';
import type { Drawing } from '../../model.ts';
import { move } from '../arrange.ts';
import { followConnectors, isConnector } from '../connect.ts';
import { Draft } from '../draft.ts';
import { everyDrawing } from '../ids.ts';
import { drawingsIn } from '../keys.ts';
import { duplicate } from '../lists.ts';
import { placedIn, slotOf, type DrawingSelection, type Placed } from '../places.ts';
import { snap } from '../snap.ts';
import { tidy, wholeUnits, type Point } from '../transform.ts';
import type { Dragged, DragOptions } from './drag.ts';
import { boxOf, into, type Held } from './grips.ts';

export const minus = ([ax, ay]: Point, [bx, by]: Point): Point => [ax - bx, ay - by];

// Where each of the drawings is that one can see, in the coordinates of the pointer.
export interface Place { readonly path: Path; readonly box: Rect; readonly isLine: boolean }
export function placesOf<D>(document: D, options: DragOptions<D>): Place[] {
  const paths = options.others ?? (options.list ? drawingsIn(document, options.list) : []);
  return paths.flatMap((path) => placedIn(document, { drawings: [{ path }] }, options)).map((placed) => ({ path: placed.path, box: boxOf(placed, options), isLine: isConnector(placed.drawing) }));
}
// What something is aligned with: the others that are there, but for lines and for the groups that it is in itself.
export function others<D>(document: D, { drawings }: DrawingSelection, options: DragOptions<D>): Rect[] {
  const own = new Set(drawings.flatMap(({ path }) => path.map((_, i) => path.slice(0, i + 1).join('/'))));
  return (options.places?.() ?? placesOf(document, options)).filter(({ path, isLine }) => !isLine && !own.has(path.join('/'))).map(({ box }) => box);
}

interface Start {
  readonly placed: readonly Placed[];
  readonly box: Rect;                      // around them all
  readonly beside: () => readonly Rect[];  // what they can be aligned with
  readonly standsAlone: boolean;           // nothing else follows from their being moved
}

function start<D>(document: D, selection: DrawingSelection, options: DragOptions<D>): Start | undefined {
  const placed = placedIn(document, selection, options, 'move');
  let beside: readonly Rect[] | undefined;
  return placed.length ? {
    placed, box: placed.map((one) => boxOf(one, options)).reduce(union), beside: () => (beside ??= others(document, selection, options)),
    standsAlone: !options.move && options.list !== undefined && areAlone(document, options.list, placed, options),
  } : undefined;
}

// They are in no group, and no connector has to be led anew: those that hold on to one of them go along, with all that they hold on to.
function areAlone(document: unknown, list: Path, placed: readonly Placed[], options: DragOptions<never>): boolean {
  if (!placed.every(({ path }) => slotOf(path)?.list.length === list.length)) return false;
  const all = (get(document, list) ?? []) as readonly Drawing[], ids = new Set(Array.from(everyDrawing(placed.map(({ drawing }) => drawing)), ({ id }) => id));
  for (const drawing of everyDrawing(all)) {
    if (!isConnector(drawing)) continue;
    const held = [drawing.connector.start, drawing.connector.end].flatMap((end) => end?.shape ?? []), own = ids.has(drawing.id);
    if (held.some((id) => ids.has(id) !== own)) return false;
  }
  const draft = new Draft<unknown>(document);
  followConnectors(draft, list, placed.map(({ path }) => path), options);
  return !draft.ops.length;                // or they are not where they should be already
}

const movedTo = ({ frame }: Placed, [dx, dy]: Point): Point => [wholeUnits(frame.x + dx), wholeUnits(frame.y + dy)];

// What `move` would say, and the document that this leads to, each at once.
const opsOf = (placed: readonly Placed[], by: Point): readonly Op[] => placed.flatMap((one): Op[] => {
  const { path, drawing: { frame } } = one, [x, y] = movedTo(one, by);
  if (!frame) return [{ path: [...path, 'frame'], set: tidy({ ...one.frame, x, y }) }];
  return [...(x === wholeUnits(frame.x) ? [] : [{ path: [...path, 'frame', 'x'], set: x }]), ...(y === wholeUnits(frame.y) ? [] : [{ path: [...path, 'frame', 'y'], set: y }])];
});
function moved<D>(document: D, list: Path, placed: readonly Placed[], by: Point): D {
  const drawings = [...get(document, list) as readonly Drawing[]];
  for (const one of placed) {
    const { path, drawing, frame } = one, [x, y] = movedTo(one, by);
    drawings[path.at(-1) as number] = { ...drawing, frame: drawing.frame ? { ...drawing.frame, x, y } : tidy({ ...frame, x, y }) };
  }
  return apply(document, { path: list, set: drawings });
}

export function moving<D>(document: D, selection: DrawingSelection, by: Point, { straight, copies, free }: Held, options: DragOptions<D>): Dragged {
  const make = (): Start | undefined => start(document, selection, options), begun = options.begun?.(make) ?? make();
  if (!begun) return { edit: { ops: [], selection } };
  const { placed, box, beside, standsAlone } = begun, isAcross = Math.abs(by[0]) >= Math.abs(by[1]), every = [0, 0.5, 1];
  const guides = (): readonly Rect[] => (copies ? [...beside(), box, ...placed.map((one) => boxOf(one, options))] : beside()); // what is copied stays where it is
  let [x, y]: Point = straight ? (isAcross ? [by[0], 0] : [0, by[1]]) : by;
  const near = options.snap && !free ? snap({ ...box, x: box.x + x, y: box.y + y }, guides(), {
    tolerance: options.tolerance, ...options.snap, ...(straight && { edges: isAcross ? { x: every, y: [] } : { x: [], y: every } }),
  }) : undefined;
  if (near) [x, y] = [x + near.dx, y + near.dy];
  const inside = into(options, placed[0]!.path), own = minus(inside([x, y]), inside([0, 0])), seen = near && { lines: near.lines, gaps: near.gaps };
  if (copies) return { edit: options.duplicate?.(document, selection, [x, y]) ?? duplicate(document, selection, { ...options, by: own }), ...seen };
  if (!standsAlone) return { edit: options.move?.(document, selection, [x, y]) ?? move(document, selection, own, options), ...seen };
  return { get edit() { return { ops: opsOf(placed, own), selection }; }, moved: { document: moved(document, options.list!, placed, own), by: [x, y] }, ...seen };
}
