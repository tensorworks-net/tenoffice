// The grid of a table: which columns and rows every cell covers. How wide the columns are is in `columns.ts`.
import type { Table, TableRow } from '../model.ts';
import { retyped } from '../resolve/retyped.ts';

export interface GridCell {
  readonly column: number;
  readonly span: number;                   // columns
  readonly rows: number;                   // how many it covers. 0: this one is covered by a cell above
}

export interface TableGrid {
  readonly edges: readonly number[];       // where columns begin, from the left edge of the table, and where the last ends
  readonly cells: readonly (readonly GridCell[])[]; // by row, then by cell
}

const WIDEST = 1000;                       // columns that a cell covers. Another person's program may say anything
export const gapColumns = (count = 0): number => Math.max(0, Math.min(count, WIDEST));
const grids = new WeakMap<Table, TableGrid['cells']>();
const inRows = new WeakMap<TableRow, readonly GridCell[]>(); // the last seen of each

export function gridCells(table: Table): TableGrid['cells'] {
  let result = grids.get(table);
  if (!result) {
    const edit = retyped(table);
    grids.set(table, (result = (edit && grids.get(edit.before)) ?? findCells(table)));
  }
  return result;
}

// Rows that cover the same cells as in an earlier version of the table are the same objects.
function findCells(table: Table): TableGrid['cells'] {
  return withMerged(table).map((cells, r) => {
    const row = table.rows[r]!, known = inRows.get(row);
    if (known === cells || known?.every(({ rows }, c) => rows === cells[c]!.rows)) return known; // all else is the row's own
    inRows.set(row, cells);
    return cells;
  });
}

function withMerged(table: Table): readonly (readonly GridCell[])[] {
  let open = new Map<number, { rows: number }>(); // merged cells that may go on in the next row, by column
  return table.rows.map((row) => {
    const above = open, isPlain = row.cells.every(({ props }) => !props.merge), known = isPlain && inRows.get(row);
    if (above.size || !isPlain) open = new Map();
    if (known) return known;
    let column = gapColumns(row.props.columnsBefore);
    return row.cells.map(({ props }) => {
      const span = Math.max(1, Math.min(props.span ?? 1, WIDEST));
      const from = props.merge === 'continue' ? above.get(column) : undefined;
      const cell = { column, span, rows: from ? 0 : 1 };
      if (from) from.rows++;
      if (from ?? props.merge) open.set(column, from ?? cell);
      column += span;
      return cell;
    });
  });
}

const counts = new WeakMap<TableGrid['cells'], number>();
export function columnCount(table: Table, cells: TableGrid['cells']): number {
  let count = counts.get(cells);
  if (count === undefined) {
    count = Math.max(1, cells.reduce((most, row, i) => Math.max(most, row.reduce((sum, cell) => Math.max(sum, cell.column + cell.span), 0)
      + gapColumns(table.rows[i]!.props.columnsAfter)), 0));
    counts.set(cells, count);
  }
  return count;
}
