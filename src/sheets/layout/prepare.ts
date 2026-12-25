// What has to be loaded and calculated before a workbook can be printed: formulas that the file has no results for, and
// those in conditional formats. An editor has its own `Calculation` and does this as it goes, so what calculates is loaded
// only here.
import type { Calculation } from '../formula/calculation.ts';
import type { Workbook } from '../model.ts';
import { parseRanges } from '../refs.ts';
import type { SheetEnvironment } from './environment.ts';

export async function prepare<E extends SheetEnvironment>(workbook: Workbook, environment: E): Promise<E & Required<Pick<SheetEnvironment, 'cells'>>> {
  const { Calculation } = await import('../formula/calculation.ts'), cells = new Calculation(workbook);
  await cells.finish();
  await loadConditions(workbook, cells);
  return { ...environment, cells };
}

// Tries every formula once, which tells the calculation what functions it needs.
export async function loadConditions(workbook: Workbook, calculation: Calculation): Promise<void> {
  workbook.sheets.forEach(({ conditions = [] }, sheet) => {
    for (const { rule, ranges } of conditions) {
      const [first] = parseRanges(ranges), formulas = 'formulas' in rule ? rule.formulas ?? [] : [];
      if (first) for (const formula of formulas) calculation.evaluate(formula, { sheet, row: first.top, column: first.left });
    }
  });
  await calculation.load();
}
