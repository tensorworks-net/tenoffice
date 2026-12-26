// A sheet that the browser scrolls, with its own bars and by touch: an element that is as large as the sheet is there for that
// alone, and a window that stays in sight shows what is where it has been scrolled to. In points of the window, from where the part that
// scrolls begins: at the end of the headings and frozen cells, in a sheet from right to left on its right.
import type { Sheet } from '../model.ts';
import type { Axis } from './axis.ts';
import type { SheetGeometry } from './geometry.ts';
import type { Scroll, SheetWindow } from './panes.ts';

type Sizes = Pick<SheetGeometry, 'rows' | 'columns'>;
const firstOf = ({ view: { split, frozenRows = 0, frozenColumns = 0 } = {} }: Pick<Sheet, 'view'>) => (split ? { row: 0, column: 0 } : { row: frozenRows, column: frozenColumns });

// Which cell is the first one then.
export function scrollAt({ rows, columns }: Sizes, sheet: Pick<Sheet, 'view'>, x: number, y: number, zoom = 1): Scroll {
  const first = firstOf(sheet), down = along(rows, first.row, y / zoom), across = along(columns, first.column, x / zoom);
  return { row: down.at, dy: down.over, column: across.at, dx: across.over };
}
function along(axis: Axis, first: number, by: number): { readonly at: number; readonly over: number } {
  const place = axis.start(first) + Math.max(0, by), at = Math.max(first, axis.at(place));
  return { at, over: Math.max(0, place - axis.start(at)) };
}

// And how far that is.
export function scrolledTo({ rows, columns }: Sizes, sheet: Pick<Sheet, 'view'>, { row, column, dx = 0, dy = 0 }: Scroll, zoom = 1): { readonly x: number; readonly y: number } {
  const first = firstOf(sheet);
  return { x: (Math.max(0, columns.start(column) - columns.start(first.column)) + dx) * zoom, y: (Math.max(0, rows.start(row) - rows.start(first.row)) + dy) * zoom };
}

// How large the element is to be, window and all: some rows and columns further than there are contents, or than is seen now.
// An element cannot be as high as a million rows in every browser, and nobody wants a scroll bar for them.
export function extentOf(sheet: Sheet, { geometry: { rows, columns }, panes, cells, zoom }: SheetWindow, more: { readonly rows?: number; readonly columns?: number } = {}): { readonly width: number; readonly height: number } {
  const { bottom, right } = panes.at(-1)!.cells, { used } = sheet.grid;
  const row = Math.min(rows.count - 1, Math.max(used?.bottom ?? 0, bottom) + (more.rows ?? 30)), column = Math.min(columns.count - 1, Math.max(used?.right ?? 0, right) + (more.columns ?? 5));
  return { width: cells.x + columns.end(column) * zoom, height: cells.y + rows.end(row) * zoom };
}
