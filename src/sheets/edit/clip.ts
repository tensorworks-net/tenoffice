// What is copied: the workbook as it was at that moment, which costs nothing as it never changes, and which of its cells.
import type { Scalar, Workbook } from '../model.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import { contains, intersection, parseRange } from '../refs.ts';
import { cellRange, selected, valuesOf, type EditContext, type SheetSelection } from './selection.ts';
import { visible, type Lines } from './visible.ts';

export interface CellClip {
  readonly workbook: Workbook;
  readonly sheet: number;
  readonly rows: readonly Lines[];         // those copied, in order: selected ones next to each other, without what a filter hides
  readonly columns: readonly Lines[];
  readonly results: ReadonlyMap<number, Scalar>; // of formulas, by `keyOf`
  readonly filled: readonly Filled[];
}

// Cells that one formula fills. If it is not copied with them, they are values.
export interface Filled {
  readonly range: CellRange;
  readonly isWhole: boolean;
}

export const keyOf = (row: number, column: number): number => row * MAX_COLUMNS + column;

// Undefined if the ranges do not fit together: several must have the same rows or the same columns.
export function copy(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): CellClip | undefined {
  const { index, sheet, ranges } = selected(workbook, selection), first = ranges[0]!;
  const sameColumns = ranges.every(({ left, right }) => left === first.left && right === first.right);
  const sameRows = ranges.every(({ top, bottom }) => top === first.top && bottom === first.bottom);
  if (!sameColumns && !sameRows) return undefined;
  const inOrder = (lines: Lines[]): Lines[] => lines.sort((a, b) => a[0] - b[0]);
  const rows = sameColumns ? inOrder(ranges.map(({ top, bottom }) => [top, bottom])) : [[first.top, first.bottom] as const];
  const columns = sameColumns ? [[first.left, first.right] as const] : inOrder(ranges.map(({ left, right }) => [left, right]));
  const results = new Map<number, Scalar>(), filled: Filled[] = [], values = valuesOf(workbook, context);
  sheet.grid.eachFormula((row, column, { array, table, dynamic }) => {
    const { calculation } = context;
    const area = dynamic && calculation ? calculation.spill(index, row, column) : parseRange(array ?? table?.range ?? '');
    const own = cellRange({ row, column });
    if (area) filled.push({ range: area, isWhole: !table && ranges.some((range) => contains(range, dynamic ? own : area)) });
    for (const range of ranges) {
      const part = intersection(range, area ?? own);
      if (!part) continue;
      for (let r = part.top; r <= part.bottom; r++) {
        for (let c = part.left; c <= part.right; c++) {
          const value = values.value(index, r, c);
          if (value !== undefined) results.set(keyOf(r, c), value);
        }
      }
    }
  });
  return {
    workbook, sheet: index, rows: rows.flatMap((lines) => visible(sheet, lines)), columns, results,
    filled: filled.filter(({ range }) => ranges.some((one) => intersection(one, range))),
  };
}

export const countOf = (lines: readonly Lines[]): number => lines.reduce((sum, [first, last]) => sum + last - first + 1, 0);

// The pieces of the source that hang together, and where each is in what is copied.
export interface Piece {
  readonly range: CellRange;
  readonly row: number;
  readonly column: number;
}
export function piecesOf({ rows, columns }: Pick<CellClip, 'rows' | 'columns'>): Piece[] {
  const pieces: Piece[] = [];
  let row = 0;
  for (const [top, bottom] of rows) {
    let column = 0;
    for (const [left, right] of columns) {
      pieces.push({ range: { top, left, bottom, right }, row, column });
      column += right - left + 1;
    }
    row += bottom - top + 1;
  }
  return pieces;
}

export const wholeOf = ({ rows, columns }: Pick<CellClip, 'rows' | 'columns'>): 'rows' | 'columns' | undefined =>
  (rows[0]![0] === 0 && rows[0]![1] === MAX_ROWS - 1 ? 'columns'
    : columns[0]![0] === 0 && columns[0]![1] === MAX_COLUMNS - 1 ? 'rows'
    : undefined);

// A range of the source where it is in the copy that begins at a place: in several parts, if rows between were not copied.
export function translated(
  clip: CellClip, range: CellRange, to: { readonly row: number; readonly column: number }, transpose = false,
): CellRange[] {
  return piecesOf(clip).flatMap((piece): CellRange[] => {
    const part = intersection(range, piece.range);
    if (!part) return [];
    const top = piece.row + part.top - piece.range.top, left = piece.column + part.left - piece.range.left;
    const height = part.bottom - part.top, width = part.right - part.left;
    return [transpose
      ? { top: to.row + left, left: to.column + top, bottom: to.row + left + width, right: to.column + top + height }
      : { top: to.row + top, left: to.column + left, bottom: to.row + top + height, right: to.column + left + width }];
  });
}
