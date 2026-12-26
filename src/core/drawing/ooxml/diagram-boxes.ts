// What somebody changed on the shape that shows a box of a diagram, as the data has it: with the box, by parts of the size
// that the layout gives it, for that is worked out anew every time. ECMA-376 part 1, 21.4.3.5.
import { entryOf } from '../../entries.ts';
import { child, elements, type XmlElement } from '../../package/xml.ts';
import { isSideways } from '../geometry/transform.ts';
import type { Frame, ShapeLook } from '../model.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { lookIn, onlyGeometry, withoutRaw, withParts, withSettings, withStyle } from './diagram-data.ts';
import { LOOK_KEYS, type ShapeChange } from './diagram-drawing.ts';
import { writeLook } from './look.ts';
import { defined } from './values.ts';

export function withShape(box: XmlElement, { from, to, keys }: ShapeChange, read: ReadContext, write: WriteContext): XmlElement {
  const moved = keys.has('frame') && from.frame && to.frame ? withSettings(box, movedBy(child(box, 'dgm:prSet')?.attributes ?? {}, from.frame, to.frame)) : box;
  const styled = keys.has('style') ? withStyle(moved, to.style) : moved, look = LOOK_KEYS.filter((key) => keys.has(key));
  if (!look.length && !keys.has('geometry')) return styled;
  const { style: _, ...own } = lookIn(box, read), now: ShapeLook = defined({ ...own, ...Object.fromEntries(look.map((key) => [key, to[key]])), ...(keys.has('geometry') && { geometry: to.geometry }) });
  const written = withoutRaw(writeLook(now, 'dgm:spPr', write)), kept = [...elements(onlyGeometry(child(box, 'dgm:spPr')))].filter(({ name }) => name === 'a:xfrm' || !keys.has('geometry'));
  return withParts(styled, { ...written, children: [...kept, ...written.children] });
}

// The sizes and places that it has now, in thousandths of a percent of what the layout gives it, and its turn.
function movedBy(settings: Readonly<Record<string, string>>, from: Frame, to: Frame): Record<string, string | undefined> {
  const said = (name: string, usual = 0): number => Number(entryOf(settings, name) ?? usual) || usual, whole = (value: number): string | undefined => (Math.round(value) ? String(Math.round(value)) : undefined);
  const [was, now] = [from, to].map((frame) => (isSideways(frame.rotation ?? 0) ? [frame.height, frame.width] : [frame.width, frame.height])) as [[number, number], [number, number]];
  const [scaleX, scaleY] = [said('custScaleX', 100000), said('custScaleY', 100000)], turn = (to.rotation ?? 0) - (from.rotation ?? 0);
  const across = to.x + to.width / 2 - from.x - from.width / 2, down = to.y + to.height / 2 - from.y - from.height / 2;
  const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;
  return {
    ...(!same(was[0], now[0]) && was[0] > 0 && { custScaleX: whole((scaleX * now[0]) / was[0]) ?? '0' }),
    ...(!same(was[1], now[1]) && was[1] > 0 && { custScaleY: whole((scaleY * now[1]) / was[1]) ?? '0' }),
    ...(!same(across, 0) && was[0] > 0 && { custLinFactX: whole(said('custLinFactX') + (across / was[0]) * scaleX) }),
    ...(!same(down, 0) && was[1] > 0 && { custLinFactY: whole(said('custLinFactY') + (down / was[1]) * scaleY) }),
    ...(!same(turn, 0) && { custAng: whole((said('custAng') + turn * 60000 + 2 * 21600000) % 21600000) }),
    ...(!from.flipH !== !to.flipH && { custFlipHor: to.flipH ? '1' : undefined }), ...(!from.flipV !== !to.flipV && { custFlipVert: to.flipV ? '1' : undefined }),
  };
}
