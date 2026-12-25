// Drawings and notes → what stands in the cells of a sheet, and what stands on the sheet itself (table:shapes).
import { entryOf } from '../../core/entries.ts';
import type { OdfTarget } from '../../core/odf/context.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { quoteSheet } from '../../core/odf/addresses.ts';
import { writeDrawing } from '../../core/odf/shapes-write.ts';
import { round, toLength } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import type { CellComment, Sheet, SheetDrawing, Workbook } from '../model.ts';
import { parseCell } from '../refs.ts';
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
  for (const comment of sheet.comments ?? []) {
    if (comment.parent !== undefined) continue;
    const things = at(comment.cell);
    if (things && !things.before.length) things.before.push(writeComment(comment, sheet, workbook, places, cells));
  }
  sheet.drawings?.forEach((one, i) => {
    const { anchor } = one, element = writeDrawing(placed(one, places), target, { attributes: aboutPlace(one, sheet, i) });
    if (!element) return;
    if ('from' in anchor) at(anchor.from.cell)?.after.push(element);
    else shapes.push(element);
  });
  return { held, ...(shapes.length && { shapes: xml('table:shapes', null, shapes) }) };
}

const TURNED = 45;                         // degrees from which on a box that is turned stands on its side

// The drawing at its place, which counts from the cell it is in.
function placed({ anchor, drawing }: SheetDrawing, places: Places): Drawing {
  const box = places.box(anchor), at = 'from' in anchor ? parseCell(anchor.from.cell) : undefined, own = drawing.frame;
  let { x, y, width, height } = box;
  // Two cells say what the box takes up when it lies on its side, not what it is
  if ('to' in anchor && isOnSide(own?.rotation ?? 0)) [x, y, width, height] = [x + (width - height) / 2, y + (height - width) / 2, height, width];
  if (own && 'to' in anchor && !width && !height) ({ width, height } = own);
  return { ...drawing, frame: { ...own, x: round(x - (at ? places.left(at.column) : 0)), y: round(y - (at ? places.top(at.row) : 0)), width: round(width), height: round(height) } } as Drawing;
}

// With the cell where it ends, if it is sized with the cells and not turned.
const aboutPlace = ({ anchor, drawing, printed }: SheetDrawing, { name }: Sheet, order: number): Record<string, string> => ({
  'draw:z-index': String(order), ...(printed === false && { 'draw:display': 'screen' }),
  ...('to' in anchor && !drawing.frame?.rotation && { 'table:end-cell-address': `${quoteSheet(name)}.${anchor.to.cell}`, 'table:end-x': toLength(anchor.to.dx), 'table:end-y': toLength(anchor.to.dy) }),
});
const isOnSide = (rotation: number): boolean => { const turn = ((rotation % 180) + 180) % 180; return turn >= TURNED && turn < 180 - TURNED; };

function writeComment(comment: CellComment, sheet: Sheet, { people = {} }: Workbook, places: Places, cells: CellWriter): XmlElement {
  const { cell, author, date, visible, threaded } = comment, name = (id: string | undefined): string => (id === undefined ? '' : entryOf(people, id) ?? id);
  const at = parseCell(cell) ?? { row: 0, column: 0 };
  const box = comment.box ? places.box(comment.box) : { x: places.left(at.column + 1) + 9, y: Math.max(places.top(at.row) - 9, 0), width: 108, height: 59 };
  // Who answers what has no place in the file: the answers follow in the text
  const answers = threaded ? (sheet.comments ?? []).filter(({ parent }) => parent === comment.id).map((answer) => `\n${name(answer.author)}:\n${plainText(answer.text)}`) : [];
  const text: string | RichText = answers.length ? plainText(comment.text) + answers.join('') : comment.text;
  return xml('office:annotation', {
    'office:display': visible ? 'true' : undefined, 'svg:x': toLength(box.x), 'svg:y': toLength(box.y), 'svg:width': toLength(box.width), 'svg:height': toLength(box.height),
  }, author !== undefined && xml('dc:creator', null, name(author)), date !== undefined && xml('dc:date', null, date), cells.paragraphs(text));
}
