// The windows of notes: those that always show, on the screen and in print, and that of the cell under the pointer.
import { type Item, type Rect, rectPath, type Scene, solid } from '../../core/paint/scene.ts';
import { type BlockParagraph, layoutBlock, paintBlock } from '../../core/text/layout.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { CellComment, Sheet, Workbook } from '../model.ts';
import { parseCell } from '../refs.ts';
import { anchorRect } from './drawings.ts';
import type { SheetEnvironment } from './environment.ts';
import { cellRect, type SheetGeometry } from './geometry.ts';
import { type Looks, looksOf } from './look.ts';
import { PIXEL } from './sizes.ts';

const PAPER = solid([255, 255, 225, 1]), INK = solid([0, 0, 0, 1]), SHADE = solid([0, 0, 0, 0.25]);
const WIDTH = 144 * PIXEL, HEIGHT = 79 * PIXEL, OFF = 11 * PIXEL, PADDING = 4 * PIXEL; // of a note that nobody has sized
const FONT = { name: 'Tahoma', size: 9 };

export const noteParagraphs = (text: RichText, plain: TextStyle, looks: Looks): BlockParagraph[] =>
  text.blocks.filter(isParagraph).map(({ content }): BlockParagraph => ({
  paragraph: { inlines: content.flatMap(({ text, props }) => (text ? [{ text, style: looks.style(props, plain) }] : [])), mark: plain },
}));

export function noteRect({ cell, box }: CellComment, geometry: SheetGeometry): Rect | undefined {
  if (box) return anchorRect(box, geometry);
  const place = parseCell(cell);
  if (!place) return undefined;
  const { x, y, width } = cellRect(geometry, place.row, place.column);
  return { x: geometry.rtl ? x - OFF - WIDTH : x + width + OFF, y: Math.max(0, y - 7 * PIXEL), width: WIDTH, height: HEIGHT };
}

// With a line to the corner of its cell.
export function paintNote(workbook: Workbook, comment: CellComment, geometry: SheetGeometry, environment: SheetEnvironment): Scene {
  const box = noteRect(comment, geometry), place = parseCell(comment.cell);
  if (!box || !place || box.width <= 0 || box.height <= 0) return [];
  const { fonts } = environment, looks = looksOf(workbook, fonts), cell = cellRect(geometry, place.row, place.column);
  const { x, y, width, height } = box, { rtl } = geometry;
  const text = layoutBlock(noteParagraphs(comment.text, looks.style(FONT), looks), { fonts, width: Math.max(1, width - 2 * PADDING) });
  const border = { paint: INK, width: PIXEL };
  return [
    { type: 'path', path: [['M', rtl ? cell.x : cell.x + cell.width, cell.y], ['L', rtl ? x + width : x, y]], stroke: border },
    { type: 'path', path: rectPath({ ...box, x: x + 2 * PIXEL, y: y + 2 * PIXEL }), fill: SHADE },
    { type: 'path', path: rectPath(box), fill: PAPER, stroke: border },
    { type: 'group', items: paintBlock(text, x + PADDING, y + PADDING), clip: rectPath(box) },
  ] satisfies Item[];
}

// Those that always show and reach into a part of the sheet. Conversations never do: they are read beside the sheet.
export const paintNotes = (
  workbook: Workbook, { comments = [] }: Sheet, area: Rect, geometry: SheetGeometry, environment: SheetEnvironment,
): Scene => comments.flatMap((comment) => {
  if (!comment.visible || comment.threaded || comment.parent !== undefined) return [];
  const box = noteRect(comment, geometry);
  const isIn = box && box.x < area.x + area.width && box.x + box.width > area.x && box.y < area.y + area.height && box.y + box.height > area.y;
  return isIn ? paintNote(workbook, comment, geometry, environment) : [];
});
