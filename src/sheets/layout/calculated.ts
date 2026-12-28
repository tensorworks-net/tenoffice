// All that has to be calculated before a workbook can be printed: formulas that the file has no results for, and those in conditional
// formats. For who always needs that, to have it from the start (`cells` of the environment); `prepare` loads it when it is asked.
import { Calculation } from '../formula/calculation.ts';
import type { Workbook } from '../model.ts';
import { loadConditions } from './conditions/load.ts';

export async function calculated(workbook: Workbook): Promise<Calculation> {
  const cells = new Calculation(workbook);
  await cells.finish();
  await loadConditions(workbook, cells);
  return cells;
}
