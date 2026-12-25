// The yellow handles of shapes: dragging one changes an adjustment of the shape's geometry. Where a handle is follows
// from the adjustments by formulas that cannot be turned round, so the value that brings it nearest to the pointer is
// searched for.
import { setEntry } from '../../entries.ts';
import type { AdjustRange, Drawing, Frame, Geometry } from '../model.ts';
import { resolveHandles, type ResolvedHandle } from '../geometry/shape.ts';
import { frameMatrix } from '../geometry/transform.ts';
import { equal } from '../../equal.ts';
import type { Edit } from '../../document/op.ts';
import { invertMatrix, transformPoint } from '../../paint/scene.ts';
import { Draft } from './draft.ts';
import { placedIn, type DrawingOptions, type DrawingSelection } from './places.ts';
import type { Point } from './transform.ts';

const geometryOf = (drawing: Drawing): Geometry | undefined => (drawing.type === 'shape' || drawing.type === 'picture' ? drawing.geometry : undefined);

// Where on the page the handles of a drawing are, by the numbers that `adjust` takes.
export function handlesOf(drawing: Drawing, frame: Frame, { presets }: DrawingOptions = {}): Point[] {
  const geometry = geometryOf(drawing), matrix = frameMatrix(frame);
  return geometry ? resolveHandles(geometry, frame.width, frame.height, presets).map(({ x, y }) => transformPoint(matrix, x, y)) : [];
}

// Drags a handle to a point on the page, or as near to it as it can go.
export function adjust<D>(document: D, selection: DrawingSelection, handle: number, to: Point, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of placedIn(document, selection, options, 'adjust').slice(0, 1)) {
    const geometry = geometryOf(drawing);
    if (!geometry) continue;
    const local = transformPoint(invertMatrix(frameMatrix(frame)), ...to);
    const values = adjusted(geometry, frame.width, frame.height, handle, local, options);
    for (const [name, value] of Object.entries(values)) draft.set([...path, 'geometry', ...('custom' in geometry ? ['custom'] : []), 'adjust', name], value);
  }
  return { ops: draft.ops, selection };
}

// The adjustments that bring a handle nearest to a point in the shape's own box.
export function adjusted(geometry: Geometry, width: number, height: number, handle: number, [x, y]: Point, { presets }: DrawingOptions = {}): Readonly<Record<string, number>> {
  const values: Record<string, number> = {};
  const resolve = (more: Readonly<Record<string, number>> = {}): ResolvedHandle | undefined => resolveHandles(withAdjust(geometry, { ...values, ...more }), width, height, presets)[handle];
  const search = (range: AdjustRange | undefined, find: typeof crossing, distance: (at: ResolvedHandle) => number): void => {
    if (!range) return;
    const low = Math.ceil(Number(range.min ?? 0)), high = Math.floor(Number(range.max ?? 0));
    setEntry(values, range.adjust, high > low ? find(low, high, (value) => distance(resolve({ [range.adjust]: value })!)) : Math.round(low));
  };
  const radius = (px: number, py: number): number => Math.hypot(px - width / 2, py - height / 2);
  const angle = (px: number, py: number): number => Math.atan2(py - height / 2, px - width / 2);
  // Where one takes the handle, and its limits, may depend on the other.
  for (let round = 0; round < ROUNDS; round++) {
    const before = { ...values }, found = resolve()?.handle;
    if (found?.type === 'xy') {
      search(found.horizontal, crossing, (at) => at.x - x);
      search((resolve()!.handle as typeof found).vertical, crossing, (at) => at.y - y);
    } else if (found) {
      search(found.angle, around, (at) => toHalfTurn(angle(at.x, at.y) - angle(x, y)));
      search((resolve()!.handle as typeof found).radius, crossing, (at) => radius(at.x, at.y) - radius(x, y));
    }
    if (equal(before, values)) break;
  }
  return values;
}

const withAdjust = (geometry: Geometry, adjust: Readonly<Record<string, number>>): Geometry =>
  ('custom' in geometry ? { custom: { ...geometry.custom, adjust: { ...geometry.custom.adjust, ...adjust } } } : { ...geometry, adjust: { ...geometry.adjust, ...adjust } });

const ROUNDS = 8, SECTORS = 48;
const toHalfTurn = (angle: number): number => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

// The whole number from `low` to `high` for which a function that only rises or only falls there is nearest to 0.
function crossing(low: number, high: number, distance: (value: number) => number): number {
  const rising = distance(high) >= distance(low);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (distance(middle) > 0 === rising) high = middle;
    else low = middle;
  }
  return Math.abs(distance(low)) <= Math.abs(distance(high)) ? low : high;
}

// The same for one that may go round: first the part where it is nearest, then in there.
function around(low: number, high: number, distance: (value: number) => number): number {
  const at = (i: number): number => Math.round(low + ((high - low) * Math.min(SECTORS, Math.max(0, i))) / SECTORS);
  let best = 0;
  for (let i = 1; i <= SECTORS; i++) if (Math.abs(distance(at(i))) < Math.abs(distance(at(best)))) best = i;
  return [crossing(at(best - 1), at(best), distance), crossing(at(best), at(best + 1), distance)].reduce((a, b) => (Math.abs(distance(b)) < Math.abs(distance(a)) ? b : a));
}
