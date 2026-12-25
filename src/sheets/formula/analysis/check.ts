// Looks through a workbook for what is probably a mistake, by the rules of Excel's error checking.
import { type Mistake, mistakeAt, MISTAKES } from '../../layout/mistakes.ts';
import { parseRanges } from '../../refs.ts';
import type { Calculation, CellAddress } from '../calculation.ts';
import { contains, isCell } from '../values.ts';

export type Problem = Mistake | 'emptyCellReference' | 'circular';
export interface ProblemCell extends CellAddress { readonly problem: Problem }

export const PROBLEMS: Readonly<Record<Problem, string>> = {
  ...MISTAKES,
  emptyCellReference: 'The formula in this cell refers to cells that are currently empty.',
  circular: 'The formula in this cell depends on its own result.',
};

export interface CheckOptions {
  readonly sheet?: number;                 // default: all of them
  readonly kinds?: readonly Problem[];     // default: all but 'emptyCellReference', which Excel only looks for when it is told to
}

// One by one, in the order of reading: large workbooks have many. The calculation should be done.
export function* findProblems(calculation: Calculation, { sheet: only, kinds }: CheckOptions = {}): Generator<ProblemCell, void> {
  const wanted = (kind: Problem): boolean => (kinds ? kinds.includes(kind) : kind !== 'emptyCellReference');
  for (const [index, sheet] of calculation.workbook.sheets.entries()) {
    if (only !== undefined && index !== only) continue;
    for (const [row, column, { formula }] of sheet.grid.cells()) {
      const mistake = mistakeAt(sheet, row, column, calculation.value(index, row, column));
      if (mistake && wanted(mistake)) yield { sheet: index, row, column, problem: mistake };
      if (formula === undefined) continue;
      if (wanted('circular') && isCircular(calculation, index, row, column)) yield { sheet: index, row, column, problem: 'circular' };
      if (wanted('emptyCellReference') && usesNothing(calculation, index, row, column) && !isIgnored(calculation, index, row, column)) yield { sheet: index, row, column, problem: 'emptyCellReference' };
    }
  }
}

function isCircular(calculation: Calculation, sheet: number, row: number, column: number): boolean {
  const formula = calculation.circular.size ? calculation.formulaIn(sheet, row, column) : undefined;
  return formula !== undefined && calculation.circular.has(formula);
}

// It names a single cell in which there is nothing.
const usesNothing = (calculation: Calculation, sheet: number, row: number, column: number): boolean =>
  calculation.precedents({ sheet, row, column }).some((area) => isCell(area) && !contains(area, sheet, row, column) && calculation.value(area.sheet, area.top, area.left) === undefined);

const isIgnored = ({ workbook: { sheets } }: Calculation, sheet: number, row: number, column: number): boolean =>
  sheets[sheet]?.ignoredErrors?.some(({ ranges, kinds }) => kinds.includes('emptyCellReference')
    && parseRanges(ranges).some(({ top, left, bottom, right }) => row >= top && row <= bottom && column >= left && column <= right)) ?? false;
