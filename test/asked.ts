// Many formulas in a workbook, and whether two answers to them are the same: for formulas-random.corpus.ts, which asks LibreOffice
// or Excel, and for formulas-excel.test.ts, which has what Excel answered.
import { isRichText, plainText } from '../src/core/text/text.ts';
import { createSheet, createWorkbook } from '../src/sheets/create.ts';
import { gridOf } from '../src/sheets/grid.ts';
import type { Cell, CellValue, Scalar, Workbook } from '../src/sheets/model.ts';
import { cellName, columnIndex } from '../src/sheets/refs.ts';
import { DATA } from './calls.ts';

// Each formula has a row of its own, or as many as it may fill if it gives an array.
export const ARRAYS = /^(MINVERSE|MMULT|MUNIT|FREQUENCY|GROWTH|TREND|LINEST|LOGEST|MODE\.MULT|TRANSPOSE|FILTER|SORT|SORTBY|UNIQUE|TAKE|DROP|TOCOL|TOROW|EXPAND|CHOOSECOLS|CHOOSEROWS|HSTACK|VSTACK|WRAPCOLS|WRAPROWS|SEQUENCE|TEXTSPLIT|INDEX|OFFSET)\(/;
export const HEIGHT = 3, WIDTH = 3;

const data: [number, number, Cell][] = Object.entries(DATA).flatMap(([letter, column]) => column.flatMap((value, at) =>
  (value === null ? [] : [[at, columnIndex(letter), typeof value === 'string' && value.startsWith('=') ? { formula: value.slice(1) } : { value }] as [number, number, Cell]])));
export const workbookOf = (formulas: readonly string[]): Workbook => {
  const cells = formulas.map((formula, i): [number, number, Cell] => {
    const at = i * HEIGHT;
    return [at, 1, ARRAYS.test(formula) ? { formula, array: `${cellName(at, 1)}:${cellName(at + HEIGHT - 1, WIDTH)}` } : { formula }];
  });
  return { ...createWorkbook(), sheets: [createSheet('Asked', 'asked', gridOf({ cells })), createSheet('Data', 'data', gridOf({ cells: data }))] };
};

export const plain = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);
export type Answer = Scalar | undefined;
const isNothing = (value: Answer): boolean => value === undefined || value === '';
// `strictly`: as Excel's answers are compared. LibreOffice has other errors than Excel for most things, in some it matters what is
// found first, and it gives numbers for truth values.
export function same(a: Answer, b: Answer, strictly: boolean): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)) || Math.abs(a - b) < 1e-13;
  if (typeof a === 'object' && typeof b === 'object') return a.error === b.error || !strictly;
  if (!strictly && typeof a === 'boolean' && typeof b === 'number') return Number(a) === b;
  if (!strictly && typeof b === 'boolean' && typeof a === 'number') return Number(b) === a;
  if (typeof a === 'string' && typeof b === 'string') return a === b || a.replaceAll('\r', '') === b.replaceAll('\r', '');
  return a === b || (isNothing(a) && isNothing(b));
}
