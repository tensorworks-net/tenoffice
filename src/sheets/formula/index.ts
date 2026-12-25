// Formulas: calculating workbooks (`calculate`, or `Calculation` for one that is being edited), and what an editor needs
// while someone types one. What the functions are called and take is in `tenoffice/sheets/formula/metadata`.
import type { Workbook } from '../model.ts';
import { Calculation, type CellAddress } from './calculation.ts';
import type { Matrix, Value } from './values.ts';

export { Calculation, type CellAddress } from './calculation.ts';
export type { Node } from './ast.ts';
export { FormulaError, parse, tryParse } from './parse.ts';
export { print } from './print.ts';
export { calculate, refreshPivots, withResults } from './results.ts';
export { isForSeveral } from './several.ts';
export { tokenize, type Token, type TokenType } from './tokens.ts';
export { callAt, completionsAt, placesIn, type CallAt, type Completion, type Completions, type PlaceInText } from './typing.ts';
export { type Area, isError, Matrix, type Value } from './values.ts';

const calculations = new WeakMap<Workbook, Calculation>();

// The result of a formula as if it were in a cell, for whoever needs one now and then. An editor asks its `Calculation`.
export async function evaluate(workbook: Workbook, formula: string, at: CellAddress): Promise<Value | Matrix> {
  let calculation = calculations.get(workbook);
  if (!calculation) calculations.set(workbook, (calculation = new Calculation(workbook)));
  await calculation.finish();
  for (;;) {
    const result = calculation.evaluate(formula, at);
    if (!(await calculation.load())) return result;
    await calculation.finish();
  }
}
