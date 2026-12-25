// Drawings and notes of sheets. A drawing stands in a cell and its place counts from there; one with a cell for its end
// is sized with the cells. Those that belong to the sheet and to no cell are in table:shapes.
import type { OdfInput } from '../../core/odf/context.ts';
import { DRAWINGS, readDrawing } from '../../core/odf/shapes.ts';
import { parseAddress } from '../../core/odf/addresses.ts';
import { length, round } from '../../core/odf/values.ts';
import { child, elements, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import type { CellComment, SheetAnchor, SheetDrawing } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import type { Places } from './places.ts';
import type { TextReader } from './texts.ts';

const placed = (drawing: Drawing): Drawing => (drawing.frame ? { ...drawing, frame: { ...drawing.frame, x: 0, y: 0 } } as Drawing : drawing);

// `cell`: where it stands. Without one its place counts from the corner of the sheet.
export function readSheetDrawing(element: XmlElement, input: OdfInput, places: Places, cell?: { readonly row: number; readonly column: number }): SheetDrawing | undefined {
  const drawing = readDrawing(element, input), { x = 0, y = 0, width = 0, height = 0, rotation } = drawing?.frame ?? {}, { attributes } = element.name === 'draw:a' ? [...elements(element)][0] ?? element : element;
  if (!drawing) return undefined;
  const own = { drawing: placed(drawing), ...(attributes['draw:display'] === 'screen' && { printed: false }) };
  if (!cell) return { anchor: { x, y, width, height }, ...own };
  const from = places.point(places.left(cell.column) + x, places.top(cell.row) + y), end = parseAddress(attributes['table:end-cell-address']), to = end && parseCell(end.cells.replaceAll('$', ''));
  // A box that is turned has no end that a cell could be named for
  if (!to || rotation) return { anchor: { from, width, height }, ...own };
  // The cell where it ends counts, whatever size is said beside it
  const anchor: SheetAnchor = { from, to: { cell: cellName(to.row, to.column), dx: round(length(attributes['table:end-x']) ?? 0, 2), dy: round(length(attributes['table:end-y']) ?? 0, 2) } }, box = places.box(anchor);
  return { anchor, ...own, ...(own.drawing.frame && box.width && box.height && { drawing: { ...own.drawing, frame: { ...own.drawing.frame, width: round(box.width), height: round(box.height) } } as Drawing }) };
}

export const isDrawing = ({ name }: XmlElement): boolean => DRAWINGS.has(name);

export function readComment(element: XmlElement, cell: { readonly row: number; readonly column: number }, texts: TextReader, places: Places, id: string): CellComment {
  const { attributes } = element, author = textContent(child(element, 'dc:creator')), date = textContent(child(element, 'dc:date')), value = texts.read(element, USUAL_NOTE)?.value ?? '';
  const x = length(attributes['svg:x']), y = length(attributes['svg:y']), width = length(attributes['svg:width']), height = length(attributes['svg:height']);
  const box: SheetAnchor | undefined = x !== undefined && y !== undefined && width && height ? { from: places.point(x, y), to: places.point(x + width, y + height) } : undefined;
  return {
    id, cell: cellName(cell.row, cell.column), ...(author && { author }), text: typeof value === 'string' ? textOf(value) : value, ...(date && { date }),
    ...(attributes['office:display'] === 'true' && { visible: true }), ...(box && { box }),
  };
}
const USUAL_NOTE = { font: { latin: 'Liberation Sans' }, size: 10 };
const textOf = (text: string): RichText => ({ blocks: text.split('\n').flatMap((line) => richText(line).blocks) });
