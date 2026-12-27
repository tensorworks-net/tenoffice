// Where the drawings of a sheet are. Apart from how they are painted, which is much more than an editor needs for that.
import type { Frame } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import type { SheetAnchor, SheetDrawing } from '../model.ts';
import { parseCell } from '../refs.ts';
import type { SheetGeometry } from './geometry.ts';
import { SCREEN } from './sizes.ts';

// A point in a cell follows that cell on paper, including the offset inside it. On Excel's printer
// a position or extent given in points of the sheet stays as it was, whatever the columns and rows do.
export function anchorRect(anchor: SheetAnchor, geometry: SheetGeometry): Rect {
  const { rows, columns, rtl, paper = SCREEN } = geometry, { rows: down, columns: across } = paper;
  const size = paper.printer === undefined ? paper : SCREEN;
  const pointOf = ({ cell, dx, dy }: { readonly cell: string; readonly dx: number; readonly dy: number }): readonly [number, number] => {
    const { row, column } = parseCell(cell) ?? { row: 0, column: 0 };
    return [columns.start(column) + Math.min(dx * across, columns.size(column)), rows.start(row) + Math.min(dy * down, rows.size(row))];
  };
  const [x, y] = 'from' in anchor ? pointOf(anchor.from) : [anchor.x * size.columns, anchor.y * size.rows];
  let width: number, height: number;
  if ('to' in anchor) {
    const [right, bottom] = pointOf(anchor.to);
    width = Math.max(0, right - x);
    height = Math.max(0, bottom - y);
  } else {
    width = Math.max(0, anchor.width * size.columns);
    height = Math.max(0, anchor.height * size.rows);
  }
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
