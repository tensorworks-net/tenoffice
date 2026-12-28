// The functions that formulas in conditional formats need, which are loaded like those of the cells. Every formula is tried once: that
// tells the calculation which ones they are.
import type { Calculation } from '../../formula/calculation.ts';
import type { Workbook } from '../../model.ts';
import { parseRanges } from '../../refs.ts';

export async function loadConditions(workbook: Workbook, calculation: Calculation): Promise<void> {
  workbook.sheets.forEach(({ conditions = [] }, sheet) => {
    for (const { rule, ranges } of conditions) {
      const [first] = parseRanges(ranges), formulas = 'formulas' in rule ? rule.formulas ?? [] : [];
      if (first) for (const formula of formulas) calculation.evaluate(formula, { sheet, row: first.top, column: first.left });
    }
  });
  await calculation.load();
}
