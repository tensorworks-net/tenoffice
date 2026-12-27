// The Calc function workbooks contain their own test programs. B3 is the upstream
// cumulative result, not a cached value we can trust or a verdict from Excel.
import assert from 'node:assert/strict';
import { Calculation } from '../../src/sheets/formula/calculation.ts';
import type { Cell, Scalar, Workbook } from '../../src/sheets/model.ts';
import { parseRange } from '../../src/sheets/refs.ts';
import type { Stage } from './example.ts';
import { releaseFile, type Fixture } from './history.ts';

export function calcSource({ file, collection, source }: Fixture): string | undefined {
  if (collection === 'Calc function tests')
    return 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/functions_test.cxx#L22-L31';
  if (!releaseFile(file) || !file.includes('/sc/qa/unit/data/functions/')) return undefined;
  // In each tagged tree the upstream B3 assertion is in this file, with different line numbers.
  return source.split('/sc/qa/')[0] + '/sc/qa/unit/functions_test.cxx';
}
export interface CalcResult {
  stage: Stage;
  result: Scalar | null;
  passed: boolean;
}

// Even with all:true, unrecognized functions can keep their cached result. Also
// clear the cells filled by arrays. Keep the original workbook intact for saving.
export async function recalculate(book: Workbook): Promise<Calculation> {
  const sheets = book.sheets.map((sheet) => {
    const cells: [number, number, Cell][] = [];
    const clear = (row: number, col: number, { value, ...cell }: Cell) => {
      if (value !== undefined) cells.push([row, col, cell]);
    };
    sheet.grid.eachFormula(clear);
    sheet.grid.eachFilling((row, column, { array }) => {
      const range = array && parseRange(array);
      if (range) for (const [r, c, cell] of sheet.grid.cells(range))
        if (r !== row || c !== column) clear(r, c, cell);
    });
    return cells.length ? { ...sheet, grid: sheet.grid.edited({ cells }) } : sheet;
  });
  const calculation = new Calculation({ ...book, sheets }, { all: true });
  await calculation.finish();
  return calculation;
}

export async function aggregate(book: Workbook, stage: Stage): Promise<CalcResult> {
  assert.ok(book.sheets[0]?.grid.cell(2, 1)?.formula, 'Missing Calc test formula in B3');
  const result = (await recalculate(book)).value(0, 2, 1) ?? null;
  return { stage, result, passed: result === true || result === 1 };
}
