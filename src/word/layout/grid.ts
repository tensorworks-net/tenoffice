// The grid of a table: which columns and rows every cell covers, and how wide the columns are.
//
// Word lays the columns out again whenever a table is opened, from the widths that cells ask for and, if the table fits
// itself to its content, from what is in them. What it came to the last time is saved as the grid, so that is where this
// starts from. Only if a word does not fit into its cell is the content measured and the widths worked out again.
import type { ContentWidth } from '../../core/text/layout.ts';
import type { Table, TableRow, TableWidth } from '../model.ts';
import { retyped } from '../resolve/retyped.ts';
import type { TableFormat } from './format.ts';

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
    let column = Math.max(0, Math.min(row.props.columnsBefore ?? 0, WIDEST));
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
      + Math.min(table.rows[i]!.props.columnsAfter ?? 0, WIDEST)), 0));
    counts.set(cells, count);
  }
  return count;
}

const points = (width: TableWidth | undefined, whole: number): number | undefined =>
  width === undefined || width === 'auto' ? undefined : typeof width === 'number' ? width || undefined : width.percent * whole || undefined;

export const tableWidth = (format: TableFormat, available: number): number | undefined => points(format.props.width, available);

// The columns' edges before anything is known of what is in the cells. They are the same object as long as the grid is.
const plain = new WeakMap<TableGrid['cells'], { readonly props: TableFormat['props']; readonly available: number; readonly edges: readonly number[] }>();
export function plainEdges(format: TableFormat, available: number): readonly number[] {
  const { props, table } = format, cells = gridCells(table), known = plain.get(cells);
  if (known?.props === props && known.available === available) return known.edges;
  const edges = columnEdges(format, available);
  plain.set(cells, { props, available, edges });
  return edges;
}

// The columns' edges. `content`, if the table has to be fitted to it, gives what a cell needs, its margins included.
export function columnEdges(format: TableFormat, available: number, content?: (row: number, cell: number) =>
  ContentWidth): readonly number[] {
  const { table } = format, cells = gridCells(table);
  const count = columnCount(table, cells), whole = tableWidth(format, available);
  const asked = askedWidths(format, cells, count, whole ?? available);
  const grid = Array.from({ length: count }, (_, i) => table.columns[i] ?? 0);
  const saved = grid.every((width) => width > 0);
  const share = (whole ?? available) / count;

  let widths: readonly number[];
  if (content) widths = fitted(cells, asked, count, whole, available, content);
  else {
    widths = grid.map((width, i) => asked[i] ?? (width || share));
    if (saved && Math.abs(sum(widths) - sum(grid)) < count) widths = grid; // the same but for what was rounded
  }
  if (whole && format.props.layout !== 'fixed' && !content) widths = scaled(widths, whole);
  const edges = [0];
  for (const width of widths) edges.push(edges.at(-1)! + width);
  return edges;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function scaled(widths: readonly number[], whole: number): readonly number[] {
  const total = sum(widths);
  return Math.abs(total - whole) < 0.5 || !total ? widths : widths.map((width) => (width * whole) / total);
}

// What the cells ask for, by column: those of one column first, then what wider cells ask beyond that.
function askedWidths({ rows }: TableFormat, cells: TableGrid['cells'], count: number, whole: number): (number | undefined)[] {
  const asked: (number | undefined)[] = Array.from({ length: count });
  const wide: { column: number; span: number; width: number }[] = [];
  for (const [r, row] of cells.entries()) {
    for (const [c, { column, span }] of row.entries()) {
      const width = points(rows[r]!.cells[c]!.props.width, whole);
      if (width === undefined) continue;
      if (span === 1) asked[column] = Math.max(asked[column] ?? 0, width);
      else wide.push({ column, span, width });
    }
  }
  for (const { column, span, width } of wide.sort((a, b) => a.span - b.span)) {
    const covered = Array.from({ length: span }, (_, i) => column + i), open = covered.filter((i) => asked[i] === undefined);
    const rest = width - covered.reduce((total, i) => total + (asked[i] ?? 0), 0);
    if (open.length === 1 && rest > 0) asked[open[0]!] = rest;
  }
  return asked;
}

// The widths of a table that fits itself to its content. No column gets thinner than its longest word while others
// have room to spare.
function fitted(
  cells: TableGrid['cells'], asked: readonly (number | undefined)[], count: number, whole: number | undefined, available: number,
  content: (row: number, cell: number) => ContentWidth,
): readonly number[] {
  const { min, max } = needed(cells, count, content);
  const wanted = max.map((width, i) => Math.max(asked[i] ?? width, min[i]!));
  const limit = whole ?? Math.min(sum(wanted), available);
  return shareOut(wanted, min, asked, limit);
}

// The edges of a table that is wider than it may be: columns give up what their longest words do not need, and if that is
// not enough, more.
export function narrowedEdges({ edges, cells }: TableGrid, limit: number, least: (row: number, cell: number) => number): readonly number[] {
  const widths = edges.slice(1).map((edge, i) => edge - edges[i]!);
  const { min } = needed(cells, widths.length, (row, cell) => { const width = least(row, cell); return { min: width, max: width }; });
  const kept = min.map((width, i) => Math.min(width, widths[i]!)), result = [0];
  for (const width of scaled(shareOut(widths, kept, widths, limit), limit)) result.push(result.at(-1)! + width);
  return result;
}

// How narrow and how wide the columns are that their cells fit into.
function needed(cells: TableGrid['cells'], count: number, content: (row: number, cell: number) => ContentWidth):
  { readonly min: readonly number[]; readonly max: readonly number[] } {
  const min = new Array<number>(count).fill(0), max = new Array<number>(count).fill(0);
  const wide: (ContentWidth & { column: number; span: number })[] = [];
  for (const [r, row] of cells.entries()) {
    for (const [c, { column, span, rows }] of row.entries()) {
      if (!rows) continue;
      const need = content(r, c);
      if (span > 1) wide.push({ ...need, column, span });
      else {
        min[column] = Math.max(min[column]!, need.min);
        max[column] = Math.max(max[column]!, need.max);
      }
    }
  }
  for (const need of wide.sort((a, b) => a.span - b.span)) {
    for (const [widths, wanted] of [[min, need.min], [max, need.max]] as const) {
      const covered = widths.slice(need.column, need.column + need.span), missing = wanted - sum(covered);
      if (missing > 0) for (let i = 0; i < need.span; i++) widths[need.column + i]! += missing * (sum(covered)
        ? covered[i]! / sum(covered) : 1 / need.span);
    }
  }
  return { min, max };
}

// Brings columns to a total width: makes them wider in proportion, or takes from what each has beyond its minimum.
function shareOut(wanted: readonly number[], min: readonly number[], asked: readonly (number | undefined)[],
  limit: number): readonly number[] {
  const total = sum(wanted), least = sum(min);
  if (total <= limit) {
    // Columns that asked for a width keep it as long as there are others to grow.
    const free = wanted.map((width, i) => (asked[i] === undefined ? width : 0)), growing = sum(free) ? free : wanted;
    return wanted.map((width, i) => width + ((limit - total) * growing[i]!) / (sum(growing) || 1));
  }
  if (least >= limit) return min;
  const spare = total - least;
  return wanted.map((width, i) => min[i]! + ((width - min[i]!) * (limit - least)) / spare);
}
