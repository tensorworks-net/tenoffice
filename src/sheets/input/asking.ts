// What is asked of the calculation while somebody works in cells: which ones a formula uses and which use a cell, and what a part of a
// formula comes to.
import { joined } from '../edit/ranges.ts';
import { cellRange, select, selected, usedPart, type EditContext, type SheetSelection } from '../edit/selection.ts';
import { dependentLevels, precedentLevels } from '../formula/analysis/trace.ts';
import type { CellAddress } from '../formula/calculation.ts';
import { fromLocal, toLocal } from '../formula/locales/index.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText } from '../formula/print.ts';
import { Matrix, type Value } from '../formula/values.ts';
import type { CellRange } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { isFormula, type Written } from './picking.ts';

type Found = CellRange & { readonly sheet: number };
const AT_ONCE = 1000, MOST = 500;          // cells that are followed, and ranges that are selected

// To the cells that the selected formulas use, or to the formulas that use the selected cells: directly, or by way of others too (`isAll`). Only those of one sheet can be selected: of this one, if there are any. Undefined: there are
// none, or nothing is calculated here.
export function followed(
  document: Workbook, selection: SheetSelection, way: 'uses' | 'usedBy', isAll: boolean, { calculation }: EditContext,
): SheetSelection | undefined {
  if (!calculation) return undefined;
  const { index: sheet, sheet: own, ranges, active } = selected(document, selection), found: Found[] = [];
  const begins: CellAddress[] = ranges.length === 1 && ranges[0]!.top === ranges[0]!.bottom && ranges[0]!.left === ranges[0]!.right ? [{ sheet, ...active }] : [];
  if (!begins.length) for (const range of ranges) {
    const used = usedPart(own, range);
    if (used) for (const [row, column] of own.grid.cells(used)) if (begins.push({ sheet, row, column }) >= AT_ONCE) break;
  }
  for (const cell of begins) {
    for (const level of way === 'uses' ? precedentLevels(calculation, cell) : dependentLevels(calculation, cell)) {
      for (const one of level) found.push('row' in one ? { sheet: one.sheet, ...cellRange(one) } : one);
      if (!isAll) break;
    }
  }
  const index = found.some((one) => one.sheet === sheet) ? sheet : found[0]?.sheet, all = joined(found.filter((one) => one.sheet === index));
  return index === undefined || !document.sheets[index] ? undefined : select(index, all.slice(0, MOST));
}

const MOST_VALUES = 1000;                  // of a range, to be written into a formula

// A formula with what is selected in it worked out, or all of it if nothing is: =A1*(1+B1) with the brackets selected is =A1*1.2 then.
// Undefined: that is nothing by itself.
export function workedOut(
  document: Workbook, selection: SheetSelection, { text, from, to }: Written, { calculation, locale }: EditContext,
): Written | undefined {
  const isAll = from === to, at = isAll ? 1 : from, end = isAll ? text.length : to, { formula } = fromLocal(text.slice(at, end), locale);
  if (!calculation || !isFormula(text) || !at || !tryParse(formula)) return undefined;
  const { index: sheet, active: { row, column } } = selected(document, selection), result = calculation.evaluate(formula, { sheet, row, column });
  if (result instanceof Matrix && result.rows * result.columns > MOST_VALUES) return undefined;
  const now = toLocal(result instanceof Matrix ? `{${Array.from({ length: result.rows }, (_, i) =>
    Array.from({ length: result.columns }, (_, j) => said(result.at(i, j))).join(',')).join(';')}}` : said(result), locale);
  const start = isAll && typeof result === 'number' ? 0 : at; // a number is no longer a formula
  return { text: text.slice(0, start) + now + text.slice(end), from: isAll ? start + now.length : start, to: start + now.length };
}
const said = (value: Value): string => constantText(value ?? 0);
