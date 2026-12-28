// What has to be loaded and calculated before a workbook can be printed (see calculated.ts). An editor has its own `Calculation` and does
// this as it goes, so what calculates is loaded only here.
import type { Calculation } from '../formula/calculation.ts';
import type { Workbook } from '../model.ts';
import type { SheetEnvironment } from './environment.ts';

export async function prepare<E extends SheetEnvironment>(workbook: Workbook, environment: E): Promise<E & { readonly cells: Calculation }> {
  return { ...environment, cells: await (await import('./calculated.ts')).calculated(workbook) };
}
