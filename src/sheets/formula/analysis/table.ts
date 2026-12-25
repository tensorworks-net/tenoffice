// What-if data tables: what a formula gives for a row of values, a column of values, or both.
import type { Op } from '../../../core/document/op.ts';
import { type CellChange, cellWith, cutsWhole, isIn, putCells } from '../../edit/selection.ts';
import type { CellRange } from '../../grid.ts';
import type { Workbook } from '../../model.ts';
import { cellName, rangeName } from '../../refs.ts';

export interface TableInputs {
  readonly row?: { readonly row: number; readonly column: number }; // the cell that the values in the first row go into
  readonly column?: { readonly row: number; readonly column: number }; // and those in the first column
}

// `range` has the values in its first row and column as well, and where both go into cells the formula is in its corner;
// where only one does, the formulas are in the other. All inside is filled with results, and changes only as a whole.
export function insertDataTable({ sheets }: Workbook, index: number, range: CellRange, { row, column }: TableInputs): Op[] {
  const sheet = sheets[index], inside: CellRange = { ...range, top: range.top + 1, left: range.left + 1 };
  if (!sheet) throw new RangeError(`There is no sheet ${index}`);
  if (inside.top > inside.bottom || inside.left > inside.right) throw new RangeError('A data table needs values in its first row or column and room for results');
  if (!row && !column) throw new RangeError('A data table needs a cell for its values to go into');
  for (const input of [row, column]) if (input && isIn(range, input.row, input.column)) throw new RangeError(`The input cell ${cellName(input.row, input.column)} is in the table itself`);
  if (cutsWhole(sheet, [inside])) throw new RangeError('This would replace a part of what one formula fills');
  const table = {
    range: rangeName(inside),
    ...(row && { rowInput: cellName(row.row, row.column) }), ...(column && { columnInput: cellName(column.row, column.column) }),
  };
  const cells = Array.from(sheet.grid.cells(inside), ([r, c, { format }]): CellChange => [r, c, cellWith(sheet, r, c, {}, format)]);
  return putCells(index, sheet, [...cells, [inside.top, inside.left, cellWith(sheet, inside.top, inside.left, { table }, sheet.grid.cell(inside.top, inside.left)?.format)]]);
}
