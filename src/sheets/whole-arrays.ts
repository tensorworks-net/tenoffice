// Arrays with all their cells, which the grid lacks until somebody has calculated the formula. In .xls and .xlsb every cell says to which
// array it belongs, and Excel ends at once if one is missing. From an .ods it drops the formula then, or ends as well.
import type { CellRange, Grid } from './grid.ts';
import type { Cell } from './model.ts';
import { parseRange } from './refs.ts';

const MOST = 1_000_000;                    // cells that are put in for one array

interface ArrayOptions {
  readonly bottom: number;                 // the last row and column there are
  readonly right: number;
  readonly value?: number;                 // of cells that have none
  readonly onDropped?: () => void;         // what would be too large becomes a value; without this it stays as it is
}

// The grid with every cell that an array fills.
export function wholeArrays(grid: Grid, { bottom, right, value, onDropped }: ArrayOptions): Grid {
  if (!grid.hasFormulas) return grid;
  const cells: [row: number, column: number, cell: Cell][] = [];
  grid.eachFormula((row, column, cell) => {
    const range = cell.array === undefined ? undefined : parseRange(cell.array);
    if (!range) return;
    const last = Math.min(range.bottom, bottom), end = Math.min(range.right, right);
    if ((last - range.top + 1) * (end - range.left + 1) > MOST) {
      if (!onDropped) return;
      const { formula: _, array: _array, dynamic: _dynamic, ...rest } = cell;
      onDropped();
      return void cells.push([row, column, rest]);
    }
    for (let r = range.top; r <= last; r++) for (let c = range.left; c <= end; c++) {
      const found = grid.cell(r, c);
      if (!found) cells.push([r, c, value === undefined ? EMPTY : { value }]);
      else if (value !== undefined && found.value === undefined && found.formula === undefined) cells.push([r, c, { ...found, value }]);
    }
  });
  return cells.length ? grid.edited({ cells }) : grid;
}

// The places of all arrays.
export function arraysOf(grid: Grid): readonly CellRange[] {
  const ranges: CellRange[] = [];
  if (grid.hasFormulas) grid.eachFormula((_row, _column, { array }) => {
    const range = array === undefined ? undefined : parseRange(array);
    if (range) ranges.push(range);
  });
  return ranges;
}

const EMPTY: Cell = { format: {} };        // a cell without anything would not stay in the grid
