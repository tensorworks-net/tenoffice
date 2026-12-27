// Whether a cell may have what somebody has written into it.
import { plainText } from '../../core/text/text.ts';
import { isValid } from '../../sheets/edit/conditions.ts';
import { type SheetSelection, selected } from '../../sheets/edit/selection.ts';
import { Calculation } from '../../sheets/formula/calculation.ts';
import { validationAt } from '../../sheets/layout/extras.ts';
import type { Validation, Workbook } from '../../sheets/model.ts';

const KINDS: Readonly<Record<Validation['type'], string>> = { any: '', list: 'This cell takes only what is in its list', whole: 'This cell takes only whole numbers', decimal: 'This cell takes only numbers', date: 'This cell takes only dates', time: 'This cell takes only times', textLength: 'This text is too long or too short', custom: 'This cell takes something else' };

// `workbook` as it is with that. What a formula comes to is not known yet, so formulas may be anywhere.
export function whyNot(workbook: Workbook, selection: SheetSelection, calculation: Calculation): { readonly why: string; readonly isWarning: boolean } | undefined {
  const { sheet, active: { row, column } } = selected(workbook, selection), validation = sheet.validations && validationAt(sheet, row, column), cell = sheet.grid.cell(row, column);
  if (!validation || !validation.error?.show || cell?.formula !== undefined) return undefined;
  // A formula of its own looks at the cell itself.
  const cells = validation.type === 'custom' ? new Calculation(workbook) : calculation;
  if (cells !== calculation) cells.calculate(500);
  const value = cell?.value, plain = typeof value === 'object' && 'blocks' in value ? plainText(value) : value;
  if (isValid(workbook, selection, plain, { calculation: cells })) return undefined;
  const { formulas: [first = '', second = ''], operator = 'between', type } = validation, isRange = second !== '' && (operator === 'between' || operator === 'notBetween') && (type === 'whole' || type === 'decimal');
  return { why: validation.error.message ?? `${KINDS[type]}${isRange ? ` ${operator === 'between' ? 'from' : 'outside'} ${first} to ${second}` : ''}`, isWarning: (validation.error.style ?? 'stop') !== 'stop' };
}
