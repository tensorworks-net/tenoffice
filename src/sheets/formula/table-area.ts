// Where the parts of a table are: Table1[[#Totals],[Price]].
import type { SheetTable } from '../model.ts';
import type { TableNode } from './ast.ts';
import { sameText } from './coerce.ts';
import type { Area } from './values.ts';

export function tableArea(node: TableNode, table: SheetTable, area: Area, row: number): Area | undefined {
  const header = table.header === false ? 0 : 1, totals = table.totals ? 1 : 0;
  let { left, right } = area;
  if (node.from !== undefined) {
    const from = columnOf(table, node.from), to = node.to === undefined ? from : columnOf(table, node.to);
    if (from < 0 || to < 0) return undefined;
    left = area.left + Math.min(from, to);
    right = area.left + Math.max(from, to);
  }
  const first = area.top + header, last = area.bottom - totals;
  const has = (part: string) => node.parts.includes(part as never);
  if (has('#This Row')) return row >= first && row <= last ? { sheet: area.sheet, top: row, bottom: row, left, right } : undefined;
  const top = has('#All') || has('#Headers') ? area.top : has('#Totals') && !has('#Data') ? area.bottom : first;
  const bottom = has('#All') || has('#Totals') ? area.bottom : has('#Headers') && !has('#Data') ? area.top : last;
  // Together with the data, headers or totals may be missing.
  if ((!has('#Data') && ((has('#Headers') && !header) || (has('#Totals') && !totals))) || top > bottom) return undefined;
  return { sheet: area.sheet, top, bottom, left, right };
}
const columnOf = (table: SheetTable, name: string): number => table.columns.findIndex((column) => sameText(column.name, name));
