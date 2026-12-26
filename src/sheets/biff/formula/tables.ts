// Where in the sheet a structured reference is: Table1[[#Totals],[Sales]]. For formats that know places only.
import { maxOf, minOf } from '../../../core/lists.ts';
import type { Node, TableNode } from '../../formula/ast.ts';
import type { CellRange } from '../../grid.ts';
import type { SheetTable } from '../../model.ts';
import { sameName, type SheetPrefix } from '../../refs.ts';
import type { Cell } from './read.ts';

export interface FoundTable { readonly table: SheetTable; readonly range: CellRange; readonly sheet?: SheetPrefix }

const LOST: Node = { type: 'error', value: '#REF!' };

export function tableNode(
  { parts, from, to = from }: Pick<TableNode, 'parts' | 'from' | 'to'>, { table, range, sheet }: FoundTable,
  here: Cell | undefined,
): Node {
  const has = (part: TableNode['parts'][number]): boolean => parts.includes(part), hasHeader = table.header !== false;
  const hasTotals = table.totals === true;
  let { top, bottom, left, right } = range;
  if (from !== undefined && to !== undefined) {
    const ends = [from, to].map((name) => table.columns.findIndex((column) => sameName(column.name, name)));
    if (ends.some((end) => end < 0)) return LOST;
    right = left + maxOf(ends);
    left += minOf(ends);
  }
  if ((has('#Headers') && !hasHeader) || (has('#Totals') && !hasTotals)) return LOST;
  const first = top + (hasHeader ? 1 : 0), last = bottom - (hasTotals ? 1 : 0);
  if (has('#This Row')) {
    if (!here || here.row < first || here.row > last) return LOST;
    top = bottom = here.row;
  } else if (!has('#All')) {
    const isPart = has('#Headers') || has('#Totals');
    if (!has('#Headers')) top = has('#Totals') && !has('#Data') ? bottom : first;
    if (!has('#Totals')) bottom = has('#Headers') && !has('#Data') ? range.top : last;
    if (!isPart && top > bottom) return LOST;
  }
  // Excel finds a row of totals only by formulas whose ranges are relative, as it writes them itself.
  const isRow = has('#This Row'), isTotal = hasTotals && !sheet && here?.row === range.bottom && here.column >= range.left && here.column <= range.right;
  const place = (row: number, column: number) => ({ row, column, ...(!isTotal && { fixedColumn: true, ...(!isRow && { fixedRow: true }) }) });
  return {
    type: 'area', from: place(top, left), ...((top !== bottom || left !== right) && { to: place(bottom, right) }),
    ...(sheet && { sheet }),
  };
}
