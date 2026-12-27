// The table and the pivot table that the active cell is in.
import { tableAt } from '../../sheets/edit/table-cells.ts';
import type { PivotTable } from '../../sheets/model.ts';
import type { TableHere } from '../../sheets/tables.ts';
import { parseRange } from '../../sheets/refs.ts';
import type { SheetsUi } from './ui.ts';

export const tableHere = (ui: SheetsUi): TableHere | undefined => (ui.hasCells && ui.sheet.tables?.length ? tableAt(ui.sheet, ui.selected.active) : undefined);

// Without the filters above it, for this is asked with every change of what is selected.
export function pivotHere(ui: SheetsUi): PivotTable | undefined {
  const { active: { row, column } } = ui.selected;
  return !ui.hasCells ? undefined : ui.sheet.pivots?.find(({ range }) => {
    const area = parseRange(range);
    return area && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
  });
}
