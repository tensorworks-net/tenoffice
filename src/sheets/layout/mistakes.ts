// What Excel marks with a green triangle: cells that look like a mistake, unless someone said that they are not one.
import { relativeKey } from '../formula/key.ts';
import type { CellRange, Grid } from '../grid.ts';
import type { Cell, Scalar, Sheet, SheetTable } from '../model.ts';
import { cellName, parseRange, parseRanges } from '../refs.ts';
import { memoize } from './memo.ts';
import { RangeIndex } from './ranges.ts';

// Named as files name what is ignored. Those that take a calculation to find, and that Excel does not look for unless it is
// told to, are in formula/analysis/check.ts.
export type Mistake = 'evalError' | 'twoDigitTextYear' | 'numberStoredAsText' | 'calculatedColumn' | 'formula' | 'formulaRange' | 'unlockedFormula';

const DIGITS = String.raw`[$€£¥]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:e[-+]?\d+)?\s*`;
const NUMBER = new RegExp(String.raw`^\s*(?:[-+]?\s*${DIGITS}%?|\(\s*${DIGITS}\))\s*$`, 'i');

const ignoredOf = memoize((ignored: NonNullable<Sheet['ignoredErrors']>): RangeIndex<readonly string[]> =>
  new RangeIndex(ignored.flatMap(({ ranges, kinds }) => parseRanges(ranges).map((range: CellRange) => ({ range, value: kinds })))));

export function mistakeAt(sheet: Sheet, row: number, column: number, value: Scalar | undefined): Mistake | undefined {
  const cell = sheet.grid.cell(row, column);
  if (!cell) return undefined;
  const ignored = sheet.ignoredErrors?.length ? ignoredOf(sheet.ignoredErrors).at(row, column).flatMap(({ value: kinds }) => kinds) : [];
  for (const [kind, test] of cell.formula === undefined ? OF_VALUES : OF_FORMULAS) if (!ignored.includes(kind) && test({ sheet, row, column, cell, value })) return kind;
  return undefined;
}

interface Place { readonly sheet: Sheet; readonly row: number; readonly column: number; readonly cell: Cell; readonly value: Scalar | undefined }
type Rules = readonly (readonly [kind: Mistake, test: (place: Place) => boolean])[];
const TWO_DIGIT_YEAR = /^\s*(?:\d{1,2}([-/.])\d{1,2}\1\d{2}|\d{1,2}[- ][a-z]{3,9}[- ]\d{2}|[a-z]{3,9} \d{1,2}, ?\d{2})\s*$/i;
const OF_VALUES: Rules = [
  ['twoDigitTextYear', ({ value }) => typeof value === 'string' && TWO_DIGIT_YEAR.test(value)],
  ['numberStoredAsText', ({ value }) => typeof value === 'string' && /\d/.test(value) && NUMBER.test(value)],
  ['calculatedColumn', (place) => place.value !== undefined && isUnlikeColumn(place)],
];
const OF_FORMULAS: Rules = [
  ['evalError', ({ value }) => typeof value === 'object'],
  ['calculatedColumn', isUnlikeColumn],
  ['formula', ({ sheet, row, column, cell }) => isOdd(sheet, row, column, cell.formula!)],
  ['formulaRange', leavesOut],
  ['unlockedFormula', ({ cell }) => cell.format?.locked === false],
];

// The column of a table has a formula, and this cell another one or none.
function isUnlikeColumn({ sheet: { tables }, row, column, cell }: Place): boolean {
  if (!tables?.length) return false;
  for (const { range, columns } of calculatedIn(tables)) {
    if (row < range.top || row > range.bottom || column < range.left || column > range.right) continue;
    const formula = columns[column - range.left]?.formula;
    return formula !== undefined && (cell.formula === undefined || relativeKey(cell.formula, row, column) !== relativeKey(formula, range.top, column));
  }
  return false;
}
// Tables with such columns, and where their data is.
const calculatedIn = memoize((tables: readonly SheetTable[]) => tables.flatMap(({ range: text, header, totals, columns }) => {
  const range = columns.some(({ formula }) => formula !== undefined) ? parseRange(text) : undefined;
  return range ? [{ columns, range: { ...range, top: range.top + (header === false ? 0 : 1), bottom: range.bottom - (totals ? 1 : 0) } }] : [];
}));

// The only range of the formula is a part of a row or a column that goes on with numbers.
function leavesOut({ sheet: { grid }, row, column, cell }: Place): boolean {
  const [, name] = ONE_RANGE.exec(cell.formula!) ?? [], range = name === undefined ? undefined : parseRange(name);
  if (!range) return false;
  const { top, left, bottom, right } = range;
  const isOther = (r: number, c: number): boolean => (r !== row || c !== column) && isNumber(grid, r, c)
    && !new RegExp(`\\b${cellName(r, c)}\\b`, 'i').test(cell.formula!.replaceAll('$', '')); // it may use it in another place
  if (left === right && top < bottom) return isOther(top - 1, left) || isOther(bottom + 1, left);
  return top === bottom && left < right && (isOther(top, left - 1) || isOther(top, right + 1));
}
const ONE_RANGE = /^[^:!"[\]]*\(\s*(\$?[A-Z]{1,3}\$?\d{1,7}:\$?[A-Z]{1,3}\$?\d{1,7})\s*[,)][^:!"[\]]*$/i;
const isNumber = (grid: Grid, row: number, column: number): boolean => {
  const cell = row >= 0 && column >= 0 ? grid.cell(row, column) : undefined;
  return typeof cell?.value === 'number' && cell.formula === undefined;
};

// The formulas on both sides, or above and below, are the same, and this one is not.
function isOdd({ grid }: Sheet, row: number, column: number, formula: string): boolean {
  const keyAt = (r: number, c: number): string | undefined => {
    const other = r >= 0 && c >= 0 ? grid.cell(r, c)?.formula : undefined;
    return other === undefined ? undefined : relativeKey(other, r, c);
  };
  let own: string | undefined;
  for (const [r, c] of [[0, 1], [1, 0]] as const) {
    const before = keyAt(row - r, column - c);
    if (before !== undefined && before === keyAt(row + r, column + c) && before !== (own ??= relativeKey(formula, row, column))) return true;
  }
  return false;
}

export const MISTAKES: Readonly<Record<Mistake, string>> = {
  evalError: 'The formula in this cell results in an error.',
  twoDigitTextYear: 'This cell contains a date string represented with only 2 digits for the year.',
  numberStoredAsText: 'The number in this cell is formatted as text or preceded by an apostrophe.',
  calculatedColumn: 'The cell in this table column does not have the formula of the column.',
  formula: 'The formula in this cell differs from the formulas in this area of the spreadsheet.',
  formulaRange: 'The formula in this cell refers to a range that has additional numbers adjacent to it.',
  unlockedFormula: 'This cell contains a formula and is not locked to protect it from being changed.',
};
