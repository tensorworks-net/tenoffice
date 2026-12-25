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
const PLAIN = internFormat({}), BOLD = internFormat({ font: { bold: true } });
const GRAY: Rgba = [166, 166, 166, 1], RED: Rgba = [192, 0, 0, 1];

// A text in one line, in the middle of the height of a box, and cut off where that ends.
export function textIn(box: Rect, text: string, { bold, paint }: { readonly bold?: boolean; readonly paint: Paint }, looks: Looks, side: 'left' | 'center' | 'right' = 'left'): Item[] {
  const look = looks.of(looks.resolved(bold ? BOLD : PLAIN)), line = { ...plainLine(text, look, looks), paint }, room = box.width - line.width;
  const x = box.x + (side === 'left' ? 0 : Math.max(0, side === 'center' ? room / 2 : room)), scene = paintLine(line, look, looks.fonts, x, box.y + (box.height - look.line.height) / 2 + look.line.ascent);
  return room < 0 ? [{ type: 'group', items: scene, clip: rectPath(box) }] : [...scene];
}

export const box = (rect: Rect, fill: Rgba | undefined, edge?: Rgba): Item[] =>
  (fill || edge ? [{ type: 'path', path: rectPath(rect), ...(fill && { fill: solid(fill) }), ...(edge && { stroke: { paint: solid(edge), width: PIXEL } }) }] : []);

// The face with the caption and the button that takes the filter away; and the room that is left.
export function paintPane({ caption }: Slicer, frame: Rect, looks: Looks, looksLike: SlicerStyle, isFiltered: boolean): { readonly scene: Item[]; readonly room: Rect } {
  const whole = { x: frame.x + PIXEL / 2, y: frame.y + PIXEL / 2, width: frame.width - PIXEL, height: frame.height - PIXEL }, scene = box(whole, looksLike.fill('wholeTable'), looksLike.edge('wholeTable'));
  if (caption === undefined) return { scene, room: { x: whole.x + EDGE, y: whole.y + EDGE, width: whole.width - 2 * EDGE, height: whole.height - 2 * EDGE } };
  const header = { ...whole, height: looks.normal.height + 8 * PIXEL }, line = looksLike.edge('headerRow', 'bottom'), low = header.y + header.height;
  const x = header.x + header.width - EDGE - 12 * PIXEL, y = header.y + (header.height - 10 * PIXEL) / 2, unit = PIXEL;
  scene.push(...box(header, looksLike.fill('headerRow')));
  if (line) scene.push(outlined([['M', header.x + EDGE, low], ['L', header.x + header.width - EDGE, low]], line, PIXEL));
  scene.push(
    ...textIn({ ...header, x: header.x + EDGE, width: Math.max(1, header.width - 3 * EDGE - 12 * PIXEL) }, caption, looksLike.text('headerRow'), looks),
    filled(polygon([x, y], [x + 9 * unit, y], [x + 5.5 * unit, y + 4.5 * unit], [x + 5.5 * unit, y + 9 * unit], [x + 3.5 * unit, y + 8 * unit], [x + 3.5 * unit, y + 4.5 * unit]), GRAY),
    outlined([['M', x + 7.5 * unit, y + 6 * unit], ['L', x + 11.5 * unit, y + 10 * unit], ['M', x + 11.5 * unit, y + 6 * unit], ['L', x + 7.5 * unit, y + 10 * unit]], isFiltered ? RED : GRAY, 1.5 * PIXEL),
  );
  return { scene, room: { x: whole.x + EDGE, y: low + EDGE, width: whole.width - 2 * EDGE, height: Math.max(0, whole.y + whole.height - low - 2 * EDGE) } };
}
