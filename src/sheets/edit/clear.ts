// Clearing cells: what they say, how they look, and what is attached to them.
import type { Op } from '../../core/document/op.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { cutConditions, cutLinks, isWithin, removeComments, removePivots, removeWhere, unmerge } from './attached.ts';
import { restyle } from './formats.ts';
import { cellWith, cutsWhole, nothing, putCells, type SheetCommand, type SheetSelection } from './selection.ts';
import { withTables } from './table-cells.ts';
import { seen } from './visible.ts';

export type Clearing = 'contents' | 'formats' | 'comments' | 'links' | 'validations' | 'all';

// Nothing happens if only a part of an array formula or a pivot table would go.
export function clear(workbook: Workbook, selection: SheetSelection, what: Clearing = 'contents'): SheetCommand {
  const { index, sheet, ranges } = seen(workbook, selection), all = what === 'all';
  if ((all || what === 'contents') && cutsWhole(sheet, ranges)) return nothing(selection);
  const ops: Op[] = [];
  if (all) ops.push(...removeWhere(index, 'tables', sheet.tables, ({ range }) => isWithin(range, ranges)));
  if (all || what === 'contents') ops.push(...removePivots(index, sheet, ranges));
  if (all || what === 'contents') ops.push(...clearContents(index, sheet, ranges));
  if (all || what === 'contents' || what === 'links') ops.push(...cutLinks(index, sheet, ranges));
  if (all || what === 'formats') {
    const emptied = all ? { ...sheet, grid: sheet.grid.edited({ cells: Array.from(contentsCleared(sheet, ranges)) }) } : sheet;
    ops.push(
      ...restyle(index, emptied, ranges, () => undefined), ...cutConditions(index, sheet, 'conditions', ranges),
      ...unmerge(index, sheet, ranges),
    );
  }
  if (all || what === 'comments') ops.push(...removeComments(index, sheet, ranges));
  if (all || what === 'validations') ops.push(...cutConditions(index, sheet, 'validations', ranges));
  return all || what === 'contents' ? withTables(workbook, index, { ops, selection }) : { ops, selection };
}

export const clearContents = (index: number, sheet: Sheet, ranges: readonly CellRange[]): Op[] =>
  putCells(index, sheet, contentsCleared(sheet, ranges));

function* contentsCleared(sheet: Sheet, ranges: readonly CellRange[]) {
  for (const range of ranges) {
    for (const [row, column, { format, value, formula, array, table }] of sheet.grid.cells(range)) {
      if (value !== undefined || formula !== undefined || array !== undefined || table !== undefined) {
        yield [row, column, cellWith(sheet, row, column, {}, format)] as const;
      }
    }
  }
}
