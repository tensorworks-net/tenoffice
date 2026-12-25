// Moving through a sheet with the keyboard, over what is hidden and merged, and to where data ends.
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Sheet } from '../model.ts';
import type { CellSource } from './environment.ts';
import type { SheetGeometry } from './geometry.ts';
import { mergeAt, mergesOf } from './view.ts';

export interface Place {
  readonly row: number;
  readonly column: number;
}
export type Direction = 'up' | 'down' | 'left' | 'right';
export type Cells = Pick<CellSource, 'value'>;

export interface Ground {                  // what one moves on
  readonly sheet: Sheet;
  readonly index: number;
  readonly geometry: SheetGeometry;
  readonly cells: Cells;
}

const isAcross = (direction: Direction): boolean => direction === 'left' || direction === 'right';
// `left` and `right` are as seen: in a sheet that runs from right to left, the next column is on the left.
const stepOf = (direction: Direction, rtl: boolean): 1 | -1 => (direction === 'down' || direction === (rtl ? 'left' : 'right') ? 1 : -1);
const COUNTS = { rows: MAX_ROWS, columns: MAX_COLUMNS };

// The next cell that can be seen, or the same at the end of the sheet. Merged cells are one, and one leaves them in the
// row or column one came into them: that of `from`.
export function neighbor({ sheet, geometry }: Pick<Ground, 'sheet' | 'geometry'>, from: Place, direction: Direction): Place {
  const step = stepOf(direction, geometry.rtl), merge = mergeAt(sheet, from.row, from.column);
  if (isAcross(direction)) {
    const column = geometry.columns.visible((merge ? (step > 0 ? merge.right : merge.left) : from.column) + step, step);
    return column === undefined ? from : { row: from.row, column };
  }
  const row = geometry.rows.visible((merge ? (step > 0 ? merge.bottom : merge.top) : from.row) + step, step);
  return row === undefined ? from : { row, column: from.column };
}

// Ctrl and an arrow: to the last cell of a stretch that has something, or over a gap to the next one that has, or to the
// end of the sheet.
export function dataEdge(ground: Ground, from: Place, direction: Direction): Place {
  const { sheet: { grid }, index, geometry, cells } = ground, across = isAcross(direction), step = stepOf(direction, geometry.rtl);
  const axis = across ? geometry.columns : geometry.rows;
  const start = across ? from.column : from.row, count = COUNTS[across ? 'columns' : 'rows'], { used } = grid;
  const has = (at: number): boolean => {
    const value = across ? cells.value(index, from.row, at) : cells.value(index, at, from.column);
    return value !== undefined && value !== '';
  };
  const place = (at: number): Place => (across ? { row: from.row, column: at } : { row: at, column: from.column });
  const next = (at: number): number | undefined => axis.visible(at + step, step);
  const end = place(axis.visible(step > 0 ? count - 1 : 0, step > 0 ? -1 : 1) ?? start);
  let at = next(start);
  if (at === undefined) return from;
  const farthest = used ? (across ? (step > 0 ? used.right : used.left) : step > 0 ? used.bottom : used.top) : start;
  // Values that spilled can lie beyond what the file has, but not by much.
  const isPast = (place: number): boolean => (place - farthest) * step > 1000;
  if (has(start) && has(at)) {
    for (let ahead = next(at); ahead !== undefined && has(ahead); ahead = next(ahead)) at = ahead;
    return place(at);
  }
  for (let ahead: number | undefined = at; ahead !== undefined && !isPast(ahead); ahead = next(ahead)) if (has(ahead)) return place(ahead);
  return end;
}

// Ctrl+End: the last cell of what is used.
export const lastCell = ({ grid }: Pick<Sheet, 'grid'>): Place => ({ row: grid.used?.bottom ?? 0, column: grid.used?.right ?? 0 });

// Ctrl+A: the cells around one, up to empty rows and columns on all sides.
export function currentRegion({ sheet, index, cells }: Omit<Ground, 'geometry'>, { row, column }: Place): CellRange {
  let { top, left, bottom, right } = mergeAt(sheet, row, column) ?? { top: row, left: column, bottom: row, right: column };
  const has = (r: number, c: number): boolean => {
    const value = r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLUMNS ? cells.value(index, r, c) : undefined;
    return value !== undefined && value !== '';
  };
  const rowHas = (r: number): boolean => {
    for (let c = left - 1; c <= right + 1; c++) if (has(r, c)) return true;
    return false;
  };
  const columnHas = (c: number): boolean => {
    for (let r = top - 1; r <= bottom + 1; r++) if (has(r, c)) return true;
    return false;
  };
  for (let grew = true; grew;) {
    grew = false;
    while (rowHas(bottom + 1)) [bottom, grew] = [bottom + 1, true];
    while (top > 0 && rowHas(top - 1)) [top, grew] = [top - 1, true];
    while (columnHas(right + 1)) [right, grew] = [right + 1, true];
    while (left > 0 && columnHas(left - 1)) [left, grew] = [left - 1, true];
  }
  // Without the empty edges that were only crossed at a corner.
  const rowIn = (r: number): boolean => { for (let c = left; c <= right; c++) if (has(r, c)) return true; return false; };
  const columnIn = (c: number): boolean => { for (let r = top; r <= bottom; r++) if (has(r, c)) return true; return false; };
  while (bottom > row && !rowIn(bottom)) bottom--;
  while (top < row && !rowIn(top)) top++;
  while (right > column && !columnIn(right)) right--;
  while (left < column && !columnIn(left)) left++;
  return { top, left, bottom, right };
}

// A selection takes merged cells as a whole.
export function withMerges({ merges }: Pick<Sheet, 'merges'>, range: CellRange): CellRange {
  if (!merges?.length) return range;
  for (let now = range; ; range = now) {
    for (const { value: { top, left, bottom, right } } of mergesOf(merges).in(range)) {
      now = { top: Math.min(now.top, top), left: Math.min(now.left, left), bottom: Math.max(now.bottom, bottom), right: Math.max(now.right, right) };
    }
    if (now.top === range.top && now.left === range.left && now.bottom === range.bottom && now.right === range.right) return range;
  }
}

// The cell a key moves to within a selection: Tab and Enter go around in it, over its ranges one after the other.
export function nextInSelection(
  { sheet, geometry }: Pick<Ground, 'sheet' | 'geometry'>, ranges: readonly CellRange[], from: Place, byRow: boolean, back = false,
): Place {
  const step = back ? -1 : 1, { rows, columns } = geometry;
  let at = Math.max(0, ranges.findIndex(({ top, left, bottom, right }) => from.row >= top && from.row <= bottom && from.column >= left && from.column <= right));
  let { row, column } = from;
  for (let tries = 0; tries < 10_000; tries++) {
    const { top, left, bottom, right } = ranges[at]!;
    const inner = byRow ? columns.visible(column + step, step) : rows.visible(row + step, step);
    const fits = inner !== undefined && (byRow ? inner >= left && inner <= right : inner >= top && inner <= bottom);
    if (fits) [row, column] = byRow ? [row, inner] : [inner, column];
    else {
      const outer = byRow ? rows.visible(row + step, step) : columns.visible(column + step, step);
      const stays = outer !== undefined && (byRow ? outer >= top && outer <= bottom : outer >= left && outer <= right);
      if (!stays) at = (at + step + ranges.length) % ranges.length;
      const range = ranges[at]!;
      const begin = {
        row: rows.visible(back ? range.bottom : range.top, step) ?? range.top, column: columns.visible(back ? range.right : range.left, step) ?? range.left,
      };
      [row, column] = stays ? (byRow ? [outer, begin.column] : [begin.row, outer]) : [begin.row, begin.column];
    }
    const merge = mergeAt(sheet, row, column);
    if (!merge || (merge.top === row && merge.left === column)) break;
  }
  return { row, column };
}

