// ODF says the lines around merged cells at the first of them, and what the covered ones say does not count. In the model, as
// in Excel, the cells along each edge have the lines of that edge.
import { formatOf, internFormat, resolveFormat } from '../format.ts';
import type { Grid } from '../grid.ts';
import type { Cell, CellBorder, CellBorders, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';

const MOST_ALONG = 10_000;                 // cells of an edge
const NONE: CellBorder = { style: 'none' };

const isSame = (one: CellBorder, other: CellBorder): boolean =>
  one.style === other.style && one.solid === other.solid && JSON.stringify(one.color) === JSON.stringify(other.color);

export function spreadBorders(grid: Grid, merges: readonly string[], styles: Pick<Workbook, 'styles'>): Grid {
  const cells: (readonly [number, number, Cell])[] = [];
  const bordersOf = (row: number, column: number): CellBorders => resolveFormat(styles, formatOf({ grid }, row, column)).borders ?? {};
  for (const name of merges) {
    const range = parseRange(name);
    if (!range) continue;
    const { top, left, bottom, right } = range, around = bordersOf(top, left);
    const add = (row: number, column: number): void => {
      if (row === top && column === left) return;
      const known = bordersOf(row, column), changes: { -readonly [Side in 'left' | 'right' | 'top' | 'bottom']?: CellBorder } = {};
      const put = (side: keyof typeof changes): void => {
        if (!isSame(around[side] ?? NONE, known[side] ?? NONE)) changes[side] = around[side] ?? NONE;
      };
      if (column === left) put('left');
      if (column === right) put('right');
      if (row === top) put('top');
      if (row === bottom) put('bottom');
      if (!Object.keys(changes).length) return;
      const own = formatOf({ grid }, row, column);
      cells.push([row, column, { ...grid.cell(row, column), format: internFormat({ ...own, borders: { ...own?.borders, ...changes } }) }]);
    };
    for (let row = top; row <= Math.min(bottom, top + MOST_ALONG); row++) {
      add(row, left);
      if (right > left) add(row, right);
    }
    for (let column = left + 1; column < right; column++) {
      add(top, column);
      if (bottom > top) add(bottom, column);
    }
  }
  return cells.length ? grid.edited({ cells }) : grid;
}
