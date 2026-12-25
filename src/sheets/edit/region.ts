// What a command is about when only one cell is selected: the table, the filtered list, or all that hangs together with it.
import type { CellRange } from '../grid.ts';
import { formatOf, resolveFormat } from '../format.ts';
import { currentRegion } from '../layout/navigate.ts';
import type { SheetSelection } from './selection.ts';
import { cellRange, isOneCell, selected, usedPart, valuesOf, type EditContext } from './selection.ts';
import { parseRange } from '../refs.ts';
import type { Workbook } from '../model.ts';
import { tableAt } from './table-cells.ts';

export interface Region {
  readonly range: CellRange;               // without the totals of a table
  readonly header: boolean;                // its first row has names
}

export function regionOf(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): Region {
  const { index, sheet, ranges, active } = selected(workbook, selection), range = ranges[0]!, here = tableAt(sheet, active), values = valuesOf(workbook, context);
  if (here) return { range: { ...here.range, bottom: here.data.bottom }, header: here.table.header !== false };
  if (!isOneCell(range)) {
    const part = usedPart(sheet, range) ?? cellRange({ row: range.top, column: range.left });
    return { range: part, header: hasHeader(workbook, index, part, context) };
  }
  const filter = sheet.filter && parseRange(sheet.filter.range);
  if (filter && active.row >= filter.top && active.row <= filter.bottom && active.column >= filter.left && active.column <= filter.right) return { range: filter, header: true };
  const region = currentRegion({ sheet, index, cells: values }, active);
  return { range: region, header: hasHeader(workbook, index, region, context) };
}

// Whether the first row looks like one of names: only text, over something else or made to stand out.
export function hasHeader(workbook: Workbook, index: number, { top, left, bottom, right }: CellRange, context: EditContext = {}): boolean {
  if (top === bottom) return false;
  const values = valuesOf(workbook, context), sheet = workbook.sheets[index]!, look = (row: number, column: number) => {
    const { font, fill } = resolveFormat(workbook, formatOf(sheet, row, column));
    return JSON.stringify([font?.bold, font?.color, fill]);
  };
  let texts = 0, isOther = false, isMarked = true;
  for (let column = left; column <= right; column++) {
    const name = values.value(index, top, column), below = values.value(index, top + 1, column);
    if (name !== undefined && name !== '') {
      if (typeof name !== 'string') return false;
      texts++;
      isMarked &&= look(top, column) !== look(top + 1, column);
    }
    isOther ||= below !== undefined && typeof below !== 'string';
  }
  return texts > 0 && (isOther || isMarked);
}
