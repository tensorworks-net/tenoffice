// Arrays as .xls and .xlsb have them: every cell of one says to which it belongs. Excel ends at once if one is missing, and they are
// missing from the grid until somebody has calculated the formula.
import type { Grid } from './grid.ts';
import type { Cell } from './model.ts';
import { parseRange } from './refs.ts';

const MOST = 1_000_000;                    // cells that are put in for one array

// The grid with every cell that an array fills, down to `bottom` and up to `right`. What would be too large is only a value.
export function wholeArrays(grid: Grid, { bottom, right }: { readonly bottom: number; readonly right: number }, onDropped: () => void): Grid {
  if (!grid.hasFormulas) return grid;
  const cells: [row: number, column: number, cell: Cell][] = [];
  grid.eachFormula((row, column, cell) => {
    const range = cell.array === undefined ? undefined : parseRange(cell.array);
    if (!range) return;
    const last = Math.min(range.bottom, bottom), end = Math.min(range.right, right);
    if ((last - range.top + 1) * (end - range.left + 1) > MOST) {
      const { formula: _, array: _array, dynamic: _dynamic, ...rest } = cell;
      onDropped();
      return void cells.push([row, column, rest]);
    }
    for (let r = range.top; r <= last; r++) for (let c = range.left; c <= end; c++) if (!grid.cell(r, c)) cells.push([r, c, EMPTY]);
  });
  return cells.length ? grid.edited({ cells }) : grid;
}

const EMPTY: Cell = { format: {} };        // a cell without anything would not stay in the grid
