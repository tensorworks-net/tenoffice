// Formulas in cells, names and conditions, whose relative places count from a base cell.
import { toFormula, toAddresses } from '../../core/odf/addresses.ts';
import { fromOpenFormula, toOpenFormula, type FormulaPlace } from '../formula/openformula.ts';
import { copyFormula } from '../formula/rewrite.ts';

interface Origin { readonly row: number; readonly column: number }

export const readFormula = (source: string): string => fromOpenFormula(source);

// A formula written for one cell, as it would be written for another.
export function movedFormula(formula: string, from: Origin, to: Origin): string {
  const rows = to.row - from.row, columns = to.column - from.column;
  return rows || columns ? copyFormula(formula, rows, columns, true) : formula;
}

export { toAddresses, toFormula, toOpenFormula, type FormulaPlace };
