// The formula of a table's column. The format only says that there is one: which it is, the cells of the column say.
import { relativeKey } from '../formula/key.ts';
import { copyFormula } from '../formula/rewrite.ts';
import type { CellRange, Grid } from '../grid.ts';
import type { SheetTable } from '../model.ts';
import { parseRange } from '../refs.ts';

export const CALCULATED = 0x800;           // the flag of a column that has one

type Place = Pick<SheetTable, 'range' | 'header' | 'totals'>;

function dataOf({ range: text, header, totals }: Place, index: number): CellRange | undefined {
  const range = parseRange(text), left = range ? range.left + index : 0;
  return range && { top: range.top + (header === false ? 0 : 1), bottom: range.bottom - (totals ? 1 : 0), left, right: left };
}

// As it is in the first row of the data. A cell may have another one, so this is what most of them have.
export function columnFormula(grid: Grid, table: Place, index: number): string | undefined {
  const data = dataOf(table, index), found = new Map<string, { readonly formula: string; readonly row: number; count: number }>();
  if (!data) return undefined;
  for (const [row, column, { formula }] of grid.cells(data)) {
    if (formula === undefined) continue;
    const key = relativeKey(formula, row, column), same = found.get(key);
    if (same) same.count++;
    else found.set(key, { formula, row, count: 1 });
  }
  const [most] = [...found.values()].sort((a, b) => b.count - a.count);
  return most && copyFormula(most.formula, data.top - most.row, 0);
}

// Whether the cells say it as the column does, so that nothing is lost.
export function isInCells(grid: Grid, table: SheetTable, index: number): boolean {
  const data = dataOf(table, index), formula = table.columns[index]?.formula, inCells = columnFormula(grid, table, index);
  return data !== undefined && formula !== undefined && inCells !== undefined
    && relativeKey(formula, data.top, data.left) === relativeKey(inCells, data.top, data.left);
}
