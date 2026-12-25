// Pivot tables of a whole workbook, for those who have no editor: see formula/results.ts.
import type { Op } from '../../core/document/op.ts';
import { select } from '../edit/selection.ts';
import type { Calculation } from '../formula/calculation.ts';
import type { Workbook } from '../model.ts';
import { refreshed } from './edit.ts';

// Tables whose data is not in the workbook stay as they are, and so do those that would run into other cells.
export const refreshAll = (workbook: Workbook, calculation: Calculation): Promise<readonly Op[]> =>
  opsOf(workbook, calculation, Object.keys(workbook.pivotCaches ?? {}));

// The tables that have never been worked out: new ones, and those that other programs leave to whoever opens the file.
export async function workOut(workbook: Workbook, calculation: Calculation): Promise<readonly Op[]> {
  const keys = new Set(
    workbook.sheets.flatMap(({ pivots = [] }) =>
      pivots.flatMap(({ cache, body }) => (body || cache === undefined ? [] : [cache])),
    ),
  );
  return keys.size ? opsOf(workbook, calculation, [...keys]) : [];
}

// Calculated fields may need functions that are not loaded.
async function opsOf(workbook: Workbook, calculation: Calculation, keys: readonly string[]): Promise<readonly Op[]> {
  let ops: readonly Op[];
  do ({ ops } = refreshed(workbook, select(0, 'A1'), keys, { calculation }, true)); while (await calculation.load());
  return ops;
}
