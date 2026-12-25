// What Excel marks with a green triangle: cells that look like a mistake, unless someone said that they are not one.
import { relativeKey } from '../formula/key.ts';
import type { CellRange } from '../grid.ts';
import type { Scalar, Sheet } from '../model.ts';
import { parseRanges } from '../refs.ts';
import { memoize } from './memo.ts';
import { RangeIndex } from './ranges.ts';

// Named as files name what is ignored.
export type Mistake = 'evalError' | 'numberStoredAsText' | 'formula';

const NUMBER = /^\s*[-+(]?\s*[$€£¥]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:e[-+]?\d+)?\s*[%)]?\s*$/i;

const ignoredOf = memoize((ignored: NonNullable<Sheet['ignoredErrors']>): RangeIndex<readonly string[]> =>
  new RangeIndex(ignored.flatMap(({ ranges, kinds }) => parseRanges(ranges).map((range: CellRange) => ({ range, value: kinds })))));

export function mistakeAt(sheet: Sheet, row: number, column: number, value: Scalar | undefined): Mistake | undefined {
  const cell = sheet.grid.cell(row, column);
  const kind = typeof value === 'object' && cell?.formula !== undefined ? 'evalError'
    : typeof value === 'string' && cell?.formula === undefined && /\d/.test(value) && NUMBER.test(value) ? 'numberStoredAsText'
      : cell?.formula !== undefined && isOdd(sheet, row, column, cell.formula) ? 'formula' : undefined;
  if (!kind || !sheet.ignoredErrors?.length) return kind;
  return ignoredOf(sheet.ignoredErrors).at(row, column).some(({ value: kinds }) => kinds.includes(kind)) ? undefined : kind;
}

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
  numberStoredAsText: 'The number in this cell is formatted as text or preceded by an apostrophe.',
  formula: 'The formula in this cell differs from the formulas in this area of the spreadsheet.',
};
