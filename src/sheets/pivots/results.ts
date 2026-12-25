// Pivot tables of a whole workbook, for those who have no editor: see formula/results.ts.
import { applyAll, type Op } from '../../core/document/op.ts';
import { select } from '../edit/selection.ts';
import { Calculation } from '../formula/calculation.ts';
import type { Workbook } from '../model.ts';
import { refreshed } from './edit.ts';

// Tables whose data is not in the workbook stay as they are, and so do those that would run into other cells.
export const refreshAll = (workbook: Workbook, calculation: Calculation): Promise<readonly Op[]> =>
  opsOf(workbook, calculation, Object.keys(workbook.pivotCaches ?? {}));

// The tables that have never been worked out.
export async function refreshNew(workbook: Workbook, calculation: Calculation): Promise<readonly Op[]> {
  const keys = new Set(
    workbook.sheets.flatMap(({ pivots = [] }) =>
      pivots.flatMap(({ cache, body }) => (body || cache === undefined ? [] : [cache])),
    ),
  );
  return keys.size ? opsOf(workbook, calculation, [...keys]) : [];
}

// Those of some caches, in a workbook that nobody has calculated yet.
export async function workOut(workbook: Workbook, caches: readonly string[]): Promise<Workbook> {
  const calculation = new Calculation(workbook);
  await calculation.finish();
  return applyAll(workbook, await opsOf(workbook, calculation, [...new Set(caches)]));
}

// Calculated fields may need functions that are not loaded.
async function opsOf(workbook: Workbook, calculation: Calculation, keys: readonly string[]): Promise<readonly Op[]> {
  let ops: readonly Op[];
  do ({ ops } = refreshed(workbook, select(0, 'A1'), keys, { calculation }, true)); while (await calculation.load());
  return ops;
}
