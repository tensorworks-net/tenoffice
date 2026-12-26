// What slicers and timelines have in common: a face with a caption, a button that takes the filter away, texts in boxes.
import type { Rgba } from '../../../core/color.ts';
import { type Item, type Paint, type Rect, rectPath, solid } from '../../../core/paint/scene.ts';
import { internFormat } from '../../format.ts';
import type { Slicer } from '../../model.ts';
import { paintLine, plainLine } from '../line.ts';
import type { Looks } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import { filled, outlined, polygon } from '../vector.ts';
import type { SlicerStyle } from './style.ts';

export const EDGE = 7 * PIXEL;
export const GAP = 3 * PIXEL;
const SIGN = 12 * PIXEL;                   // the width of the button that takes the filter away
const PLAIN = internFormat({}), BOLD = internFormat({ font: { bold: true } });
const GRAY: Rgba = [166, 166, 166, 1], RED: Rgba = [192, 0, 0, 1];

type Side = 'left' | 'center' | 'right';
interface TextLook {
  readonly bold?: boolean;
  readonly paint: Paint;
}

// A text in one line, in the middle of the height of a box, and cut off where that ends.
export function textIn(box: Rect, text: string, { bold, paint }: TextLook, looks: Looks, side: Side = 'left'): Item[] {
  const look = looks.of(looks.resolved(bold ? BOLD : PLAIN)), line = { ...plainLine(text, look, looks), paint };
  const room = box.width - line.width, before = side === 'left' ? 0 : Math.max(0, side === 'center' ? room / 2 : room);
  const scene = paintLine(line, look, looks.fonts, box.x + before, box.y + (box.height - look.line.height) / 2 + look.line.ascent);
  return room < 0 ? [{ type: 'group', items: scene, clip: rectPath(box) }] : [...scene];
}

export function box(rect: Rect, fill: Rgba | undefined, edge?: Rgba): Item[] {
  if (!fill && !edge) return [];
  return [{ type: 'path', path: rectPath(rect), ...(fill && { fill: solid(fill) }), ...(edge && { stroke: { paint: solid(edge), width: PIXEL } }) }];
}

export const inside = ({ x, y, width, height }: Rect, by: number): Rect =>
  ({ x: x + by, y: y + by, width: Math.max(0, width - 2 * by), height: Math.max(0, height - 2 * by) });

// A track, and on it the thumb.
export const scrollBar = (track: Rect, thumb: Partial<Rect>): Item[] =>
  [...box(track, [240, 240, 240, 1]), ...box({ ...track, ...thumb }, [205, 205, 205, 1])];

// A funnel with a cross.
function clearSign(x: number, y: number, isFiltered: boolean): Item[] {
  const at = (right: number, down: number) => [x + right * PIXEL, y + down * PIXEL] as const;
  return [
    filled(polygon(at(0, 0), at(9, 0), at(5.5, 4.5), at(5.5, 9), at(3.5, 8), at(3.5, 4.5)), GRAY),
    outlined([['M', ...at(7.5, 6)], ['L', ...at(11.5, 10)], ['M', ...at(11.5, 6)], ['L', ...at(7.5, 10)]], isFiltered ? RED : GRAY, 1.5 * PIXEL),
  ];
}

export interface Pane {
  readonly scene: Item[];
  readonly room: Rect;                     // that is left
}

const headerOf = (frame: Rect, { normal }: Looks): Rect => ({ ...inside(frame, PIXEL / 2), height: normal.height + 8 * PIXEL });
// The button that takes the filter away, with some room around it.
export function clearButton(frame: Rect, looks: Looks): Rect {
  const { x, y, width, height } = headerOf(frame, looks);
  return { x: x + width - EDGE - SIGN - 3 * PIXEL, y, width: SIGN + 6 * PIXEL, height };
}

// The face with the caption and the button that takes the filter away.
export function paintPane({ caption }: Slicer, frame: Rect, looks: Looks, style: SlicerStyle, isFiltered: boolean): Pane {
  const whole = inside(frame, PIXEL / 2), scene = box(whole, style.fill('wholeTable'), style.edge('wholeTable')), room = roomIn(caption, frame, looks);
  if (caption === undefined) return { scene, room };
  const header = headerOf(frame, looks), end = header.x + header.width - EDGE, low = header.y + header.height;
  scene.push(...box(header, style.fill('headerRow')));
  const line = style.edge('headerRow', 'bottom');
  if (line) scene.push(outlined([['M', header.x + EDGE, low], ['L', end, low]], line, PIXEL));
  const title = { ...header, x: header.x + EDGE, width: Math.max(1, header.width - 3 * EDGE - SIGN) };
  scene.push(...textIn(title, caption, style.text('headerRow'), looks), ...clearSign(end - SIGN, header.y + (header.height - 10 * PIXEL) / 2, isFiltered));
  return { scene, room };
}

// What the caption leaves of a slicer.
export function roomIn(caption: string | undefined, frame: Rect, looks: Looks): Rect {
  const { x, y, width, height } = inside(frame, PIXEL / 2), above = caption === undefined ? 0 : looks.normal.height + 8 * PIXEL;
  return inside({ x, y: y + above, width, height: height - above }, EDGE);
}
