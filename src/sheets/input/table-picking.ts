// Cells of a table that are pointed at for a formula, by the names of their columns as Excel writes them: Sales[Price], or [@Price] in
// the row that the formula is in.
import type { TablePart } from '../formula/ast.ts';
import { print } from '../formula/print.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet } from '../model.ts';
import { contains, type Place } from '../refs.ts';
import { escaped, tablesOf } from '../tables.ts';

// `cell`: where the formula is, if that is on the same sheet. Undefined: they have no name, for they are only some rows of it.
export function tableReferenceTo(range: CellRange, sheet: Pick<Sheet, 'tables'>, cell: Place | undefined): string | undefined {
  const here = tablesOf(sheet).find((one) => contains(one.range, range));
  if (!here) return undefined;
  const { table, data, range: all } = here, { top, bottom, left, right } = range, isWide = left === all.left && right === all.right;
  const names = [left, right].map((column) => table.columns[column - all.left]!.name), [from = '', to = ''] = names;
  const isInside = cell !== undefined && contains(all, { top: cell.row, bottom: cell.row, left: cell.column, right: cell.column });
  const name = isInside ? '' : table.name;
  if (top === bottom && top === cell?.row && top >= data.top && top <= data.bottom) {
    const [first, last] = names.map((one) => `[${escaped(one)}]`), isPlain = /^[\p{L}\p{N}_]+$/u.test(from);
    return `${name}[@${isWide && left < right ? '' : left < right ? `${first}:${last}` : isPlain ? from : first}]`;
  }
  const parts = partsOf(range, all, data);
  if (!parts || (isWide && !parts.length)) return parts && table.name;
  return print({ type: 'table', table: parts.length ? table.name : name, parts, ...(!isWide && { from, ...(left < right && { to }) }) });
}

// Which rows of the table these are, all of them.
function partsOf({ top, bottom }: CellRange, all: CellRange, data: CellRange): readonly TablePart[] | undefined {
  const is = (first: number, last: number): boolean => top === first && bottom === last, hasHeader = all.top < data.top, hasTotals = all.bottom > data.bottom;
  if (is(data.top, data.bottom)) return [];
  if (is(all.top, all.bottom)) return ['#All'];
  if (hasHeader && is(all.top, all.top)) return ['#Headers'];
  if (hasTotals && is(all.bottom, all.bottom)) return ['#Totals'];
  if (hasHeader && is(all.top, data.bottom)) return ['#Headers', '#Data'];
  return hasTotals && is(data.top, all.bottom) ? ['#Data', '#Totals'] : undefined;
}
