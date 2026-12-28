// Where shapes are. Each has a system of its own, from its lower left corner up; a pin of it stands at a place in the
// system of the group or page that it is in, and it is mirrored and turned about that.
import type { Point } from '../formula/value.ts';
import type { SheetView } from './sheets.ts';

// x' = ax + cy + e, y' = bx + dy + f, as in core/paint/scene.ts
export type Placement = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export function placement(view: SheetView): Placement {
  const angle = view.number('Angle'), cos = Math.cos(angle), sin = Math.sin(angle), across = view.is('FlipX') ? -1 : 1, up = view.is('FlipY') ? -1 : 1;
  const a = across * cos, b = across * sin, c = -up * sin, d = up * cos, x = view.number('LocPinX'), y = view.number('LocPinY');
  return [a, b, c, d, view.number('PinX') - a * x - c * y, view.number('PinY') - b * x - d * y];
}

const apply = ([a, b, c, d, e, f]: Placement, { x, y }: Point): Point => ({ x: a * x + c * y + e, y: b * x + d * y + f });
// They only turn and mirror, so they can always be undone.
const undo = ([a, b, c, d, e, f]: Placement, { x, y }: Point): Point => {
  const size = a * d - b * c, right = x - e, up = y - f;
  return { x: (d * right - c * up) / size, y: (a * up - b * right) / size };
};

export const toParent = (view: SheetView, point: Point): Point => (view.shape ? apply(placement(view), point) : point);

export function toPage(view: SheetView, point: Point): Point {
  for (let one: SheetView | undefined = view; one?.shape; one = one.parent) point = apply(placement(one), point);
  return point;
}

export function fromPage(view: SheetView | undefined, point: Point): Point {
  const chain: SheetView[] = [];
  for (let one = view; one?.shape; one = one.parent) chain.push(one);
  for (const one of chain.reverse()) point = undo(placement(one), point);
  return point;
}
