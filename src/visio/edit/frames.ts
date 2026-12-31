// Shapes as frames on the page: a box in points from the top left, turned about its middle and mirrored. That is what people
// drag, and what the arithmetic of core/drawing/edit is about. A shape says the same with its pin, its size and its angle,
// in the system of the group that it is in, and a line with its two ends.
import type { Path } from '../../core/document/op.ts';
import type { Frame } from '../../core/drawing/model.ts';
import { HANDLES, type Handle, type Placement } from '../../core/drawing/edit/arrange.ts';
import { turn } from '../../core/drawing/edit/transform.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import { invertMatrix, multiply, transformPoint, type Matrix } from '../../core/paint/scene.ts';
import { sizeOf, type PageSize } from '../resolve/pages.ts';
import type { Point } from '../formula/value.ts';
import type { VisioDocument } from '../model.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { fromPage, placement, toPage } from '../resolve/transform.ts';
import { isLocked, rounded, viewAt } from './context.ts';
import { setByHand } from './redirect.ts';

// A line, or whatever else has two ends.
export const isLine = (view: SheetView): boolean => view.find({ cell: 'BeginX', key: 'BeginX' }) !== undefined && view.find({ cell: 'EndX', key: 'EndX' }) !== undefined;

export const pointOnPage = ({ x, y }: Point, { height, scale }: PageSize): readonly [number, number] => [x * scale, height - y * scale];
export const pointInDrawing = ([x, y]: readonly [number, number], { height, scale }: PageSize): Point => ({ x: x / scale, y: (height - y) / scale });

type Linear = readonly [a: number, b: number, c: number, d: number];
const times = ([a, b, c, d]: Linear, [p, q, r, s]: Linear): Linear => [a * p + c * q, b * p + d * q, a * r + c * s, b * r + d * s];
const back = ([a, b, c, d]: Linear): Linear => { const size = a * d - b * c || 1; return [d / size, -b / size, -c / size, a / size]; };

// How a shape is turned and mirrored, seen from the page. Everything here only turns and mirrors.
function linearOf(view: SheetView | undefined): Linear {
  let all: Linear = [1, 0, 0, 1];
  for (let one = view; one?.shape; one = one.parent) { const [a, b, c, d] = placement(one); all = times([a, b, c, d], all); }
  return all;
}

export function frameOf(view: SheetView, page: PageSize): Frame {
  const width = view.number('Width'), height = view.number('Height'), [x, y] = pointOnPage(toPage(view, { x: width / 2, y: height / 2 }), page), [a, b, c, d] = linearOf(view), wide = Math.abs(width) * page.scale, high = Math.abs(height) * page.scale;
  const isMirrored = a * d - b * c < 0, across = isMirrored && view.is('FlipX') ? -1 : 1, up = isMirrored && across > 0 ? -1 : 1, both = !isMirrored && view.is('FlipX') && view.is('FlipY') ? -1 : 1;
  const degrees = (((-Math.atan2(b * across * both, a * across * both) * 180) / Math.PI) % 360 + 360) % 360, turned = Math.round(degrees * 1e6) / 1e6;
  return { x: x - wide / 2, y: y - high / 2, width: wide, height: high, ...(turned && turned !== 360 && { rotation: turned }), ...(across * both < 0 && { flipH: true }), ...(up * both < 0 && { flipV: true }) };
}

export const endsOf = (view: SheetView, page: PageSize): readonly [begin: readonly [number, number], end: readonly [number, number]] => {
  const on = (end: 'Begin' | 'End'): readonly [number, number] => { const point = { x: view.number(`${end}X`), y: view.number(`${end}Y`) }; return pointOnPage(view.parent ? toPage(view.parent, point) : point, page); };
  return [on('Begin'), on('End')];
};

// A length or a place in a group is said as a part of the group, so that it goes on with that when the group is made larger.
function put(draft: Draft<VisioDocument>, path: Path, view: SheetView, name: string, value: number, along?: 'Width' | 'Height', explicit = false): boolean {
  if (Math.abs(view.number(name) - value) < 1e-9) {
    const found = view.find({ cell: name, key: name });
    if (found && (!explicit || !found.formula)) return true;
  }
  const { parent } = view, size = along && parent?.shape ? parent.number(along) : 0;
  return setByHand(draft, path, view, name, { value: rounded(value), ...(size && { formula: `Sheet.${parent!.id}!${along}*${rounded(value / size)}` }) });
}

export function setEnd(draft: Draft<VisioDocument>, path: Path, end: 'Begin' | 'End', to: readonly [number, number], view = viewAt(draft.document, path)!, explicit = false): void {
  const page = sizeOf(view.page.common.drawing, view.page.contents), point = pointInDrawing(to, page), { x, y } = view.parent ? fromPage(view.parent, point) : point;
  put(draft, path, view, `${end}X`, x, 'Width', explicit);
  put(draft, path, view, `${end}Y`, y, 'Height', explicit);
}

// `ends`: of a line only these go along, for the others hold on to something.
export interface Framed {
  readonly path: Path;
  readonly frame: Frame;
  readonly ends?: readonly ('Begin' | 'End')[];
  readonly typed?: Placement;              // assigning even the old number replaces an unguarded formula
  readonly handle?: Handle | 'center';     // the opposite edge stays put when the new size is constrained
}
export const setFrame = (draft: Draft<VisioDocument>, path: Path, frame: Frame): void => setFrames(draft, [{ path, frame }]);

// Puts shapes where the frames say, as far as they let themselves be moved, made larger and turned. None of them is in
// another. First all get their sizes and angles and then their places, so that the page is looked at only twice. `anyway`: also
// those that are locked in their place, for it is the page that moves under them.
export function setFrames(draft: Draft<VisioDocument>, all: readonly Framed[], anyway = false): void {
  const { document } = draft, near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6, placed: (Framed & { readonly view: SheetView; readonly isSame: boolean })[] = [];
  for (const edit of all) {
    const { path, frame, typed, ends = ['Begin', 'End'] } = edit;
    const view = viewAt(document, path);
    if (!view?.shape) continue;
    const page = sizeOf(document, view.page.contents), old = frameOf(view, page);
    if (isLine(view)) {
      const sized = (now: number, was: number): number => (was > 1e-6 ? now / was : 1), scaled: Matrix = [sized(frame.width, old.width), 0, 0, sized(frame.height, old.height), 0, 0];
      const change = multiply(multiply(frameMatrix(frame), scaled), invertMatrix(frameMatrix(old))), [begin, end] = endsOf(view, page);
      const assignBoth = !!typed || !near(frame.x, old.x) || !near(frame.y, old.y);
      if (ends.includes('Begin')) setEnd(draft, path, 'Begin', transformPoint(change, ...begin), view, assignBoth);
      if (ends.includes('End')) setEnd(draft, path, 'End', transformPoint(change, ...end), view, assignBoth);
      continue;
    }
    const { rotation = 0, flipH = false, flipV = false } = frame, angle = -rotation * Math.PI / 180, across = flipH ? -1 : 1, up = flipV ? -1 : 1, cos = Math.cos(angle), sin = Math.sin(angle);
    const isWider = !near(frame.width, old.width), isHigher = !near(frame.height, old.height), isTurned = !near(rotation, old.rotation ?? 0) || flipH !== (old.flipH ?? false) || flipV !== (old.flipV ?? false);
    if ((isWider || typed?.width !== undefined) && !isLocked(view, 'Width')) put(draft, path, view, 'Width', frame.width / page.scale, 'Width', true);
    if ((isHigher || typed?.height !== undefined) && !isLocked(view, 'Height')) put(draft, path, view, 'Height', frame.height / page.scale, 'Height', true);
    if (isTurned || typed?.rotation !== undefined) {
      const outer = linearOf(view.parent), wanted = times(back(outer), [cos * across, sin * across, -sin * up, cos * up]), isMirrored = outer[0] * outer[3] - outer[1] * outer[2] < 0, flipX = isMirrored ? !flipH : flipH, own = flipX ? -1 : 1;
      if (!isLocked(view, 'Rotate')) setByHand(draft, path, view, 'Angle', { value: rounded(Math.atan2(wanted[1] * own, wanted[0] * own)), unit: 'DEG' });
      if (flipX !== view.is('FlipX')) setByHand(draft, path, view, 'FlipX', { value: flipX ? 1 : 0 });
      if (flipV !== view.is('FlipY')) setByHand(draft, path, view, 'FlipY', { value: flipV ? 1 : 0 });
    }
    placed.push({ ...edit, view, isSame: !isWider && !isHigher && !isTurned });
  }
  // The pin stands somewhere in a shape, mostly in the middle, and with another size in another place
  const sized = draft.document;
  for (const { path, frame, view, isSame, handle, typed } of placed) {
    const now = isSame ? view : viewAt(sized, path, true)!, page = sizeOf(document, view.page.contents), { parent } = view;
    const [a, b, c, d] = placement(now), width = now.number('Width'), height = now.number('Height');
    let dx = 0, dy = 0;
    if (!isSame && (handle || typed)) {
      const dw = (Math.abs(width) * page.scale - frame.width) / 2, dh = (Math.abs(height) * page.scale - frame.height) / 2;
      if (handle && handle !== 'center') {
        const [u, v] = HANDLES[handle];
        [dx, dy] = turn([u * dw, v * dh], frame.rotation ?? 0);
      } else if (typed) { dx = dw; dy = dh; }
    }
    const middle = pointInDrawing([frame.x + frame.width / 2 + dx, frame.y + frame.height / 2 + dy], page), { x, y } = parent ? fromPage(parent, middle) : middle;
    const right = offset(draft, path, view, now, 'LocPinX', 'Width', width, !!handle), above = offset(draft, path, view, now, 'LocPinY', 'Height', height, !!handle);
    if (anyway || !isLocked(view, 'MoveX')) put(draft, path, view, 'PinX', x + a * right + c * above, 'Width', typed?.x !== undefined);
    if (anyway || !isLocked(view, 'MoveY')) put(draft, path, view, 'PinY', y + b * right + d * above, 'Height', typed?.y !== undefined);
  }
}

// When a dragged size changes but the local pin is fixed, Visio writes its current
// fraction for future resizes. It moves the pin using the old fraction for this drag.
function offset(draft: Draft<VisioDocument>, path: Path, before: SheetView, now: SheetView, name: 'LocPinX' | 'LocPinY', along: 'Width' | 'Height', size: number, dragging: boolean): number {
  const pin = now.number(name);
  if (dragging && size && pin && before !== now && Math.abs(before.number(name) - pin) < 1e-9) {
    const old = before.number(along);
    if (old && Math.abs(old - size) > 1e-9 && setByHand(draft, path, before, name, { value: pin, formula: `${along}*${rounded(pin / size)}` })) return (pin / old - 0.5) * size;
  }
  return pin - size / 2;
}
