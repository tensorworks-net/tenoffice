// Where the parts of form controls are: what is painted there, and what a click there is on.
import type { Rect } from '../../../core/paint/scene.ts';
import { PIXEL } from '../sizes.ts';
import { isOn, whole } from './settings.ts';
import { type ControlState, numberIn } from './state.ts';

const BUTTON = 16 * PIXEL;

export interface BarParts {
  readonly lies: boolean;
  readonly less: Rect;                     // the button at the beginning
  readonly more: Rect;
  readonly track: Rect;
  readonly thumb?: Rect;                   // absent: there is no room for one
}

// Two buttons with a track between them, on which a thumb shows how far one is, from 0 to 1.
export function barParts(box: Rect, lies: boolean, at: number): BarParts {
  const [length, across] = lies ? [box.width, box.height] : [box.height, box.width], button = Math.min(across, BUTTON, length / 2);
  const part = (from: number, size: number): Rect => (lies ? { ...box, x: box.x + from, width: size } : { ...box, y: box.y + from, height: size });
  const track = length - 2 * button, thumb = Math.min(button, track / 2);
  return {
    lies, less: part(0, button), more: part(length - button, button), track: part(button, track),
    ...(track > 4 && { thumb: part(button + Math.max(0, Math.min(1, at)) * (track - thumb), thumb) }),
  };
}

// What a scroll bar or a spinner goes from and to, and by how much.
export interface Limits {
  readonly low: number;
  readonly high: number;
  readonly step: number;
  readonly page: number;
}
export const limitsOf = ({ settings: { min, max, inc, page } }: Pick<ControlState, 'settings'>): Limits =>
  ({ low: whole(min), high: whole(max, 100), step: whole(inc, 1), page: whole(page, 10) });

export function scrollParts(box: Rect, state: ControlState): BarParts {
  const { low, high } = limitsOf(state);
  return barParts(box, isOn(state.settings['horiz']), high > low ? (numberIn(state) - low) / (high - low) : 0);
}

// That for less comes first where it lies, and last where it stands.
export function spinButtons({ x, y, width, height }: Rect, { settings }: Pick<ControlState, 'settings'>): { readonly lies: boolean; readonly less: Rect; readonly more: Rect } {
  if (isOn(settings['horiz'])) return { lies: true, less: { x, y, width: width / 2, height }, more: { x: x + width / 2, y, width: width / 2, height } };
  return { lies: false, more: { x, y, width, height: height / 2 }, less: { x, y: y + height / 2, width, height: height / 2 } };
}

export function buttonOfDrop(box: Rect): Rect {
  const width = Math.min(BUTTON, box.width);
  return { ...box, x: box.x + box.width - width, width };
}

// The scroll bar of a list, whose entries are `height` high, and how many of them can be scrolled out of sight.
export function listBar(box: Rect, { first, count }: Pick<ControlState, 'first' | 'count'>, height: number): BarParts & { readonly hidden: number } {
  const hidden = Math.max(0, count - Math.floor(box.height / height)), width = Math.min(BUTTON, box.width);
  return { ...barParts({ ...box, x: box.x + box.width - width, width }, false, hidden ? first / hidden : 0), hidden };
}
