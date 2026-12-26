// Where in tables something is, and which cells are selected. A selection from one cell to another covers the rectangle
// between them, with all of every merged cell that it touches.
import { get, samePath, type Path } from '../../core/document/op.ts';
import { maxOf, minOf } from '../../core/lists.ts';
import { rangeOf, select, textOf, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import { blockStarts, isParagraph, locate, textLength, type RichText } from '../../core/text/text.ts';
import { gridCells, type GridCell } from '../layout/grid.ts';
import type { Table, WordDocument } from '../model.ts';

export interface CellPlace {
  readonly table: Path;
  readonly row: number;
  readonly cell: number;
}

// The cells around a text, from the inside out.
export function cellsAround(document: WordDocument, path: Path): CellPlace[] {
  const places: CellPlace[] = [];
  for (let i = path.length - 5; i > 0; i--) {
    if (path[i + 1] !== 'rows' || path[i + 3] !== 'cells') continue;
    const table = path.slice(0, i + 1);
    if ((get(document, table) as Table | undefined)?.type === 'table') places.push({ table, row: path[i + 2] as number, cell: path[i + 4] as number });
  }
  return places;
}

export const cellPath = ({ table, row, cell }: CellPlace): Path => [...table, 'rows', row, 'cells', cell];
export const contentPath = (place: CellPlace): Path => [...cellPath(place), 'content'];

// A rectangle of a table's grid; `bottom` and `right` are outside.
export interface Rect {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface SelectedCells {
  readonly path: Path;                     // of the table
  readonly table: Table;
  readonly grid: readonly (readonly GridCell[])[];
  readonly width: number;                  // in columns
  readonly rect: Rect;
  readonly several: boolean;               // it is cells that are selected, and not text in one
}

export const gridWidth = (table: Table): number =>
  maxOf(gridCells(table).map((row, r) => (row.at(-1) ? row.at(-1)!.column + row.at(-1)!.span : 0) + (table.rows[r]!.props.columnsAfter ?? 0)), table.columns.length);

// The cells that a selection is in or covers, in the innermost table that has them all. Undefined outside of tables.
export function selectedCells(document: WordDocument, selection: TextSelection): SelectedCells | undefined {
  const around = cellsAround(document, selection.anchor.path);
  for (const focus of cellsAround(document, selection.focus.path)) {
    const anchor = around.find(({ table }) => samePath(table, focus.table));
    if (anchor) return cellsBetween(document, focus.table, anchor, focus);
  }
  // A table as a whole, selected from outside.
  const { path, from, to } = rangeOf(document, selection), table = to === from + 1 ? get(document, [...path, from]) as Table | undefined : undefined;
  if (table?.type !== 'table' || !table.rows.length) return undefined;
  const last = table.rows.length - 1;
  return { ...cellsBetween(document, [...path, from], { row: 0, cell: 0 }, { row: last, cell: table.rows[last]!.cells.length - 1 }), several: true };
}

function cellsBetween(document: WordDocument, path: Path, a: Omit<CellPlace, 'table'>, b: Omit<CellPlace, 'table'>): SelectedCells {
  const table = get(document, path) as Table, grid = gridCells(table);
  const boxes = [a, b].map(({ row, cell }) => boxOf(grid, row, cell));
  const rect = {
    top: minOf(boxes.map(({ top }) => top)), bottom: maxOf(boxes.map(({ bottom }) => bottom)),
    left: minOf(boxes.map(({ left }) => left)), right: maxOf(boxes.map(({ right }) => right)),
  };
  return { path, table, grid, width: gridWidth(table), rect: wholeCells(grid, rect), several: a.row !== b.row || a.cell !== b.cell };
}

// What a cell takes up. One that is covered by a cell above stands for that one.
export function boxOf(grid: readonly (readonly GridCell[])[], row: number, cell: number): Rect {
  const { column = 0, span = 1 } = grid[row]?.[cell] ?? {};
  let top = row;
  while (top > 0 && grid[top]?.find((other) => other.column === column)?.rows === 0) top--;
  const rows = grid[top]?.find((other) => other.column === column)?.rows || 1;
  return { top, bottom: top + rows, left: column, right: column + span };
}

// The rectangle made larger until no cell is cut by it.
export function wholeCells(grid: readonly (readonly GridCell[])[], rect: Rect): Rect {
  let { top, bottom, left, right } = rect;
  for (let again = true; again; ) {
    again = false;
    for (let row = top; row < bottom; row++) {
      for (const [cell, { column, span }] of (grid[row] ?? []).entries()) {
        if (column >= right || column + span <= left) continue;
        const box = boxOf(grid, row, cell);
        if (box.top >= top && box.bottom <= bottom && box.left >= left && box.right <= right) continue;
        top = Math.min(top, box.top);
        bottom = Math.max(bottom, box.bottom);
        left = Math.min(left, box.left);
        right = Math.max(right, box.right);
        again = true;
      }
    }
  }
  return { top, bottom, left, right };
}

// The cells of a rectangle by row and index, those that are covered by another only if asked for.
export function* cellsIn({ grid, rect }: Pick<SelectedCells, 'grid' | 'rect'>, covered = false): Generator<{ readonly row: number; readonly cell: number } & GridCell> {
  for (let row = rect.top; row < rect.bottom; row++) {
    for (const [cell, place] of (grid[row] ?? []).entries()) {
      if ((covered || place.rows) && place.column >= rect.left && place.column < rect.right) yield { row, cell, ...place };
    }
  }
}

// ---- texts ----

const wholeText = (document: WordDocument, path: Path): TextRange => ({ path, from: 0, to: textLength(textOf(document, path)) });

// The texts of a selection: a stretch of one, with those of the tables in the middle of it, or those of the selected cells.
export function rangesOf(document: WordDocument, selection: TextSelection): TextRange[] {
  const cells = selectedCells(document, selection);
  if (cells?.several) {
    return [...cellsIn(cells)].flatMap(({ row, cell }) => withTables(document, wholeText(document, contentPath({ table: cells.path, row, cell }))));
  }
  return withTables(document, rangeOf(document, selection));
}

function withTables(document: WordDocument, range: TextRange): TextRange[] {
  const { path, from, to } = range, ranges = [range];
  if (from === to) return ranges;
  const text = textOf(document, path), starts = blockStarts(text);
  for (let index = locate(text, from).index; index < text.blocks.length && starts[index]! < to; index++) {
    const block = text.blocks[index]!;
    if (block.type !== 'table' || starts[index]! < from) continue;
    const table = block as Table, grid = gridCells(table);
    for (const [row, { cells }] of table.rows.entries()) {
      for (const [cell] of cells.entries()) if (grid[row]![cell]!.rows) ranges.push(...withTables(document, wholeText(document, contentPath({ table: [...path, starts[index]!], row, cell }))));
    }
  }
  return ranges;
}

// ---- selecting ----

export function selectCells(document: WordDocument, path: Path, rect: Rect): TextSelection | undefined {
  const table = get(document, path) as Table, grid = gridCells(table), cells = [...cellsIn({ grid, rect })];
  const first = cells[0], last = cells.at(-1);
  if (!first || !last) return undefined;
  const from = contentPath({ table: path, ...first }), to = contentPath({ table: path, ...last });
  if (samePath(from, to)) return select(from, 0, textLength(textOf(document, from)));
  return { anchor: { path: from, offset: 0 }, focus: { path: to, offset: textLength(textOf(document, to)) } };
}

const widen = (change: (cells: SelectedCells) => Partial<Rect>) => (document: WordDocument, selection: TextSelection): TextSelection => {
  const cells = selectedCells(document, selection);
  return cells ? selectCells(document, cells.path, { ...cells.rect, ...change(cells) }) ?? selection : selection;
};
export const selectCell = widen(() => ({}));
export const selectRows = widen(({ width }) => ({ left: 0, right: width }));
export const selectColumns = widen(({ table }) => ({ top: 0, bottom: table.rows.length }));

export function selectTable(document: WordDocument, selection: TextSelection): TextSelection {
  const cells = selectedCells(document, selection);
  if (!cells) return selection;
  const path = cells.path.slice(0, -1), at = cells.path.at(-1) as number;
  return select(path, at, at + 1);
}

// Whether there is nothing in a text but one empty paragraph.
export const isBlank = ({ blocks }: RichText): boolean => blocks.length === 0 || (blocks.length === 1 && isParagraph(blocks[0]) && !blocks[0].content.length);
