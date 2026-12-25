// Where the drawings of a sheet are. Apart from how they are painted, which is much more than an editor needs for that.
import type { Frame } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import type { SheetAnchor, SheetDrawing } from '../model.ts';
import { parseCell } from '../refs.ts';
import type { SheetGeometry } from './geometry.ts';
import { SCREEN } from './sizes.ts';

// Where an anchor is on the sheet. A place in a cell is never beyond the cell's end. On paper Excel stretches drawings with
// the cells, whatever holds them.
export function anchorRect(anchor: SheetAnchor, geometry: SheetGeometry): Rect {
  const { rows, columns, rtl, paper: { rows: down, columns: across } = SCREEN } = geometry;
  const pointOf = ({ cell, dx, dy }: { readonly cell: string; readonly dx: number; readonly dy: number }): readonly [number, number] => {
    const { row, column } = parseCell(cell) ?? { row: 0, column: 0 };
    return [columns.start(column) + Math.min(dx * across, columns.size(column)), rows.start(row) + Math.min(dy * down, rows.size(row))];
  };
  const [x, y] = 'from' in anchor ? pointOf(anchor.from) : [anchor.x * across, anchor.y * down];
  const [right, bottom] = 'to' in anchor ? pointOf(anchor.to) : [x + anchor.width * across, y + anchor.height * down];
  const width = Math.max(0, right - x), height = Math.max(0, bottom - y);
  return { x: rtl ? -x - width : x, y, width, height };
}

// A quarter turn leaves a drawing's anchor around it as it was before it was turned, or as Excel says: around it as it is
// seen when it is turned by more than 45 degrees.
export function frameOfDrawing({ anchor, drawing }: SheetDrawing, geometry: SheetGeometry): Frame {
  const { x, y, width, height } = anchorRect(anchor, geometry), { rotation = 0, flipH, flipV } = drawing.frame ?? {};
  const quarter = (((rotation % 180) + 180) % 180), lies = 'to' in anchor && quarter >= 45 && quarter < 135;
  const box = lies ? { x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width } : { x, y, width, height };
  return { ...box, ...(rotation && { rotation }), ...(flipH && { flipH }), ...(flipV && { flipV }) };
}
