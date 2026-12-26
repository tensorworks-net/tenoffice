// Single cells that come and go, while others move over to where they were or make room for them. Where that would tear
// merged cells apart, nothing is done. Like merging, it is not tracked.
import type { Op } from '../../../core/document/op.ts';
import { maxOf } from '../../../core/lists.ts';
import type { TextEdit, TextSelection } from '../../../core/text/edit/index.ts';
import type { GridCell } from '../../layout/grid.ts';
import type { TableCell, TableRow, WordDocument } from '../../model.ts';
import type { SelectedCells } from '../cells.ts';
import { cellLike, inCell, setRow, withCells } from './parts.ts';
import { deleteRows, rowBetween } from './rows.ts';

// Takes the selected cells away. What is right of them moves to the left, so that their rows end earlier; or what is below
// moves up, so that there are empty cells at the bottom.
export function deleteCells(document: WordDocument, selection: TextSelection, shift: 'left' | 'up'): TextEdit {
  return withCells(document, selection, (cells) => {
    const { path, table, grid, rect: { top, bottom, left, right } } = cells;
    if (shift === 'up') return { untracked: true, ops: isEven(cells) ? moveColumn(cells, top - bottom, table.rows.length) : [], selection: inCell(path, top, indexAt(grid[top]!, left)) };
    const rows = table.rows.slice(top, bottom), chosen = rows.map((_, i) => indexAt(grid[top + i]!, right) - indexAt(grid[top + i]!, left));
    if (rows.every(({ cells }, i) => cells.length === chosen[i])) return deleteRows(document, selection);
    if (isTorn(cells) || rows.some(({ cells }, i) => cells.length === chosen[i])) return [];
    const ops = rows.flatMap((_, i): Op[] => (chosen[i] ? [
      { path: [...path, 'rows', top + i, 'cells'], at: indexAt(grid[top + i]!, left), remove: chosen[i]!, insert: [] },
      ...setRow(document, path, top + i, { columnsAfter: cells.width - endOf(grid[top + i]!) + right - left }),
    ] : []));
    return { untracked: true, ops, selection: inCell(path, top, Math.min(indexAt(grid[top]!, left), rows[0]!.cells.length - chosen[0]! - 1)) };
  });
}

// As many empty cells as are selected in their place, which move to the right, so that their rows get longer, or down, for
// which the table gets more rows.
export function insertCells(document: WordDocument, selection: TextSelection, shift: 'right' | 'down'): TextEdit {
  return withCells(document, selection, (cells) => {
    const { path, table, grid, width, rect: { top, bottom, left, right } } = cells, first = indexAt(grid[top]!, left);
    if (shift === 'down') return { untracked: true, ops: isEven(cells) ? moveColumn(cells, bottom - top, table.rows.length + bottom - top) : [], selection: inCell(path, top, first) };
    if (isTorn(cells)) return [];
    const wider = maxOf(grid.slice(top, bottom).map((places) => endOf(places) + right - left), width);
    const ops: Op[] = wider > table.columns.length ? [{ path: [...path, 'columns'], at: table.columns.length, remove: 0, insert: Array.from({ length: wider - table.columns.length }, (_, i) => table.columns[left + (i % (right - left))] ?? 36) }] : [];
    for (const [r, places] of grid.entries()) {
      const isIn = r >= top && r < bottom, from = indexAt(places, left), chosen = isIn ? table.rows[r]!.cells.slice(from, indexAt(places, right)) : [];
      if (chosen.length) ops.push({ path: [...path, 'rows', r, 'cells'], at: from, remove: 0, insert: chosen.map((cell) => cellLike(cell)) });
      if (chosen.length || wider > width) ops.push(...setRow(document, path, r, { columnsAfter: wider - endOf(places) - (chosen.length ? right - left : 0) || null }));
    }
    return { untracked: true, ops, selection: inCell(path, top, first) };
  });
}

const indexAt = (places: readonly GridCell[], column: number): number => places.filter((place) => place.column < column).length;
const endOf = (places: readonly GridCell[]): number => (places.length ? places.at(-1)!.column + places.at(-1)!.span : 0);

// Whether a cell to the right of these goes on above or below their rows.
const isTorn = ({ grid, rect: { top, bottom, right } }: SelectedCells): boolean => [top, bottom].some((row) => grid[row]?.some(({ column, rows }) => column >= right && rows === 0));

// Whether all cells below are like these, one under the other.
function isEven({ grid, rect: { top, left, right } }: SelectedCells): boolean {
  const shape = (places: readonly GridCell[]): string => places.filter(({ column }) => column >= left && column < right).map(({ column, span, rows }) => `${column} ${span} ${rows}`).join();
  return grid.slice(top).every((places) => shape(places) === shape(grid[top]!)) && grid[top]!.every(({ column, rows }) => column < left || column >= right || rows === 1);
}

// The cells in these columns, from the first selected row on, `by` rows further down or up in a table of so many rows.
function moveColumn({ path, table, grid, rect: { top, left, right } }: SelectedCells, by: number, length: number): Op[] {
  const last = table.rows.length - 1, from = (row: number): number => indexAt(grid[row]!, left), count = indexAt(grid[top]!, right) - from(top);
  const moved = (row: number): TableCell[] => {
    const own = Math.min(row, last), cells = table.rows[own]!.cells.slice(from(own), from(own) + count), old = row - by >= top && row - by <= last ? table.rows[row - by]!.cells.slice(from(row - by), from(row - by) + count) : undefined;
    return old ?? cells.map((cell) => cellLike(cell));
  };
  const more = Array.from({ length: length - table.rows.length }, (_, i): TableRow => {
    const row = rowBetween(table, grid, last, table.rows.length), at = from(last);
    return { ...row, cells: [...row.cells.slice(0, at), ...moved(table.rows.length + i), ...row.cells.slice(at + count)] };
  });
  return [
    ...table.rows.slice(top).map((_, i): Op => ({ path: [...path, 'rows', top + i, 'cells'], at: from(top + i), remove: count, insert: moved(top + i) })),
    ...(more.length ? [{ path: [...path, 'rows'], at: table.rows.length, remove: 0, insert: more }] : []),
  ];
}
