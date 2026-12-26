// Drawings and notes → what stands in the cells of a sheet, and what stands on the sheet itself (table:shapes).
import { entryOf } from '../../core/entries.ts';
import type { OdfTarget } from '../../core/odf/context.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { quoteSheet } from '../../core/odf/addresses.ts';
import { pictureSize } from '../../core/odf/fills.ts';
import { writeDrawing } from '../../core/odf/shapes-write.ts';
import { round, toLength } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { sizeIn } from '../layout/cell-pictures.ts';
import { asItLooked } from '../looked.ts';
import type { Cell, Sheet, SheetDrawing, Workbook } from '../model.ts';
import { cellName, parseCell, parseRange } from '../refs.ts';
import { writeComment } from './comments.ts';
import type { CellWriter } from './write-cells.ts';
import type { Places } from './places.ts';
import type { HeldThings } from './write-rows.ts';

export interface DrawnThings {
  readonly held: ReadonlyMap<number, ReadonlyMap<number, HeldThings>>;
  readonly shapes?: XmlElement;
}

type Held = { before: XmlElement[]; after: XmlElement[] };

export function writeDrawings(sheet: Sheet, workbook: Workbook, target: OdfTarget, places: Places, cells: CellWriter): DrawnThings {
  const held = new Map<number, Map<number, Held>>(), shapes: XmlElement[] = [];
  const at = (cell: string): Held | undefined => {
    const place = parseCell(cell);
    if (!place) return undefined;
    const row = held.get(place.row) ?? new Map<number, Held>(), things = row.get(place.column) ?? { before: [], after: [] };
    held.set(place.row, row.set(place.column, things));
    return things;
  };
  const answers = Map.groupBy(sheet.comments ?? [], ({ parent }) => parent);
  for (const comment of answers.get(undefined) ?? []) {
    const things = at(comment.cell);
    if (things && !things.before.length) things.before.push(writeComment(comment, answers.get(comment.id) ?? [], workbook, places, cells));
  }
  const drawings = [...(sheet.drawings ?? []).map((one) => ({ ...one, drawing: asItLooked(one) })), ...cellPictures(sheet, workbook, places)];
  if (drawings.length > (sheet.drawings?.length ?? 0)) target.out.warn('Pictures in cells are written as pictures that lie over them');
  drawings.forEach((one, i) => {
    const { anchor } = one, element = writeDrawing(placed(one, places), target, { attributes: aboutPlace(one, sheet, i) });
    if (!element) return;
    if ('from' in anchor && one.move !== 'absolute') at(anchor.from.cell)?.after.push(element);
    else shapes.push(element);
  });
  return { held, ...(shapes.length && { shapes: xml('table:shapes', null, shapes) }) };
}

const TURNED = 45;                         // degrees from which on a box that is turned stands on its side

// The pictures that are the values of cells, as large as they are there, at the lower left as if nothing else was said.
function cellPictures({ grid, merges = [] }: Sheet, { media }: Workbook, places: Places): SheetDrawing[] {
  const found: SheetDrawing[] = [];
  if (Object.keys(media).length) grid.scan((row, column, value) => {
    const { picture, format }: Cell = typeof value === 'object' && 'error' in value ? grid.cell(row, column)! : {};
    if (!picture) return;
    const cell = cellName(row, column), { bottom, right } = merges.map((range) => parseRange(range)).find((range) => range?.top === row && range.left === column) ?? { bottom: row, right: column };
    const room = { x: 0, y: 0, width: places.left(right + 1) - places.left(column), height: places.top(bottom + 1) - places.top(row) }, data = entryOf(media, picture.media)?.data, { width, height } = sizeIn(room, picture, data && pictureSize(data));
    const { horizontal, vertical } = format?.align ?? {}, across = horizontal === 'center' ? 0.5 : horizontal === 'right' ? 1 : 0, down = vertical === 'top' ? 0 : vertical === 'center' ? 0.5 : 1;
    found.push({
      anchor: { from: { cell, dx: Math.max((room.width - width) * across, 0), dy: Math.max((room.height - height) * down, 0) }, width, height },
      drawing: { type: 'picture', id: `in ${cell}`, image: { type: 'image', media: picture.media }, ...(picture.text && { description: picture.text }) },
    });
  });
  return found;
}

// The drawing at its place, which counts from the cell it is in.
function placed({ anchor, drawing, move }: SheetDrawing, places: Places): Drawing {
  const box = places.box(anchor), at = 'from' in anchor && move !== 'absolute' ? parseCell(anchor.from.cell) : undefined, own = drawing.frame;
  let { x, y, width, height } = box;
  // Two cells say what the box takes up when it lies on its side, not what it is
  if ('to' in anchor && isOnSide(own?.rotation ?? 0)) [x, y, width, height] = [x + (width - height) / 2, y + (height - width) / 2, height, width];
  if (own && 'to' in anchor && !width && !height) ({ width, height } = own);
  return { ...drawing, frame: { ...own, x: round(x - (at ? places.left(at.column) : 0)), y: round(y - (at ? places.top(at.row) : 0)), width: round(width), height: round(height) } } as Drawing;
}

// With the cell where it ends, if it is sized with the cells and not turned.
const aboutPlace = ({ anchor, drawing, printed, move = 'twoCell' }: SheetDrawing, { name }: Sheet, order: number): Record<string, string> => ({
  'draw:z-index': String(order), ...(printed === false && { 'draw:display': 'screen' }),
  ...('to' in anchor && move === 'twoCell' && !drawing.frame?.rotation && { 'table:end-cell-address': `${quoteSheet(name)}.${anchor.to.cell}`, 'table:end-x': toLength(anchor.to.dx), 'table:end-y': toLength(anchor.to.dy) }),
});
const isOnSide = (rotation: number): boolean => { const turn = ((rotation % 180) + 180) % 180; return turn >= TURNED && turn < 180 - TURNED; };
