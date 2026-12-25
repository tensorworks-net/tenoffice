// The rows and columns of an area that can be seen, with their places on the screen, from left to right whichever way the
// sheet runs. On a screen every edge is moved to a whole pixel, so that lines are sharp and all equally thick.
import type { Rect } from '../../core/paint/scene.ts';
import type { CellRange } from '../grid.ts';
import type { SheetGeometry } from './geometry.ts';

export interface Span {
  readonly index: number;                  // of the row or column
  readonly start: number;                  // its top or left
  readonly size: number;
}

export interface Frame {
  readonly rows: readonly Span[];
  readonly columns: readonly Span[];
  readonly pixel: number;
  readonly origin: Point;
  readonly begins: Point;                  // where the sheet does, whose first lines have no pixel before them
  rect(range: CellRange): Rect;            // of any cells, on the same pixels
}

export interface Point {
  readonly x: number;
  readonly y: number;
}
const BEGINNING: Point = { x: 0, y: 0 };

export const snap = (place: number, pixel: number): number => (pixel ? Math.round(place / pixel) * pixel : place);

// `origin` is the place of the sheet from which everything is counted.
export function frameOf(geometry: SheetGeometry, { top, left, bottom, right }: CellRange, pixel: number, origin = BEGINNING): Frame {
  const { rows, columns, rtl } = geometry;
  const x = (column: number): number => { // where a column begins, counted from the left
    const place = snap(columns.start(column), pixel);
    return (rtl ? -place : place) - origin.x;
  };
  const y = (row: number): number => snap(rows.start(row), pixel) - origin.y;
  const spans = columns.lines(left, right).map(({ index }): Span => {
    const a = x(index), b = x(index + 1);
    return { index, start: Math.min(a, b), size: Math.abs(b - a) };
  });
  return {
    pixel, origin, begins: { x: rtl ? -Infinity : -origin.x, y: -origin.y },
    rows: rows.lines(top, bottom).map(({ index }): Span => ({ index, start: y(index), size: y(index + 1) - y(index) })),
    columns: rtl ? spans.reverse() : spans,
    rect(range) {
      const a = x(range.left), b = x(range.right + 1), from = y(range.top);
      return { x: Math.min(a, b), y: from, width: Math.abs(b - a), height: y(range.bottom + 1) - from };
    },
  };
}

// An area with the next row and column that can be seen on each side, whose borders it shares.
export function widened({ rows, columns }: SheetGeometry, { top, left, bottom, right }: CellRange): CellRange {
  return {
    top: rows.visible(top - 1, -1) ?? top, left: columns.visible(left - 1, -1) ?? left,
    bottom: rows.visible(bottom + 1) ?? bottom, right: columns.visible(right + 1) ?? right,
  };
}
