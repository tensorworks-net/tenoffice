// What-if data tables: what a formula gives for a row of values, a column of values, or both.
import type { Op } from '../../../core/document/op.ts';
import type { CellRange, GridEdit } from '../../grid.ts';
import type { Cell, Workbook } from '../../model.ts';
import { cellName, rangeName } from '../../refs.ts';

export interface TableInputs {
  readonly row?: { readonly row: number; readonly column: number }; // the cell that the values in the first row go into
  readonly column?: { readonly row: number; readonly column: number }; // and those in the first column
}

// `range` has the values in its first row and column as well, and where both go into cells the formula is in its corner;
// where only one does, the formulas are in the other. All inside is filled with results, and changes only as a whole.
export function insertDataTable({ sheets }: Workbook, sheet: number, range: CellRange, { row, column }: TableInputs): Op[] {
  const grid = sheets[sheet]?.grid, inside: CellRange = { ...range, top: range.top + 1, left: range.left + 1 };
  if (!grid) throw new RangeError(`There is no sheet ${sheet}`);
  if (inside.top > inside.bottom || inside.left > inside.right) throw new RangeError('A data table needs values in its first row or column and room for results');
  if (!row && !column) throw new RangeError('A data table needs a cell for its values to go into');
  for (const input of [row, column]) if (input && input.row >= range.top && input.row <= range.bottom && input.column >= range.left && input.column <= range.right) throw new RangeError(`The input cell ${cellName(input.row, input.column)} is in the table itself`);
  const cells: (readonly [row: number, column: number, cell: Cell | null])[] = [];
  for (const [r, c, { format }] of grid.cells(inside)) if (r !== inside.top || c !== inside.left) cells.push([r, c, format ? { format } : null]);
  const format = grid.cell(inside.top, inside.left)?.format;
  cells.unshift([inside.top, inside.left, {
    table: { range: rangeName(inside), ...(row && { rowInput: cellName(row.row, row.column) }), ...(column && { columnInput: cellName(column.row, column.column) }) }, ...(format && { format }),
  }]);
  return [{ path: ['sheets', sheet, 'grid'], edit: { cells } satisfies GridEdit }];
}
