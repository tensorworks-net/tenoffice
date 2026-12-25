// The cells of a sheet, with its rows' and columns' sizes. Sparse, and immutable: an edit gives a new grid that shares
// all it did not touch.
import type { Editable } from '../core/document/op.ts';
import type { Cell, ColumnInfo, RowInfo } from './model.ts';

export const MAX_ROWS = 1_048_576, MAX_COLUMNS = 16_384;

export type GridEdit =
  // Cells to replace; null empties one.
  | { readonly cells: readonly (readonly [row: number, column: number, cell: Cell | null])[] }
  // Rows or columns come in or go, and those after them move.
  | { readonly insert: 'rows' | 'columns'; readonly at: number; readonly count: number }
  | { readonly delete: 'rows' | 'columns'; readonly at: number; readonly count: number }
  // Properties for `count` of them from `at`; a property that is null is taken away.
  | { readonly rows: { readonly [K in keyof RowInfo]?: RowInfo[K] | null }; readonly at: number; readonly count: number }
  | { readonly columns: { readonly [K in keyof ColumnInfo]?: ColumnInfo[K] | null }; readonly at: number; readonly count: number };

export interface CellRange {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;                 // inclusive, as `right`
  readonly right: number;
}

export interface Grid extends Editable<GridEdit> {
  edited(edit: GridEdit): Grid;
  cell(row: number, column: number): Cell | undefined;
  row(index: number): RowInfo | undefined;
  column(index: number): ColumnInfo | undefined;
  readonly used: CellRange | undefined;    // the smallest range with all cells that have a value, a formula or a format
  cells(range?: CellRange): Iterable<readonly [row: number, column: number, cell: Cell]>; // row by row
  rows(): Iterable<readonly [index: number, count: number, info: RowInfo]>;    // stretches with the same properties
  columns(): Iterable<readonly [index: number, count: number, info: ColumnInfo]>;
}
