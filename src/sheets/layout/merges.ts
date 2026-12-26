// Which cells of a sheet are merged into one: for painting it, and for all that goes from cell to cell.
import type { CellRange } from '../grid.ts';
import type { Sheet } from '../model.ts';
import { parseRange } from '../refs.ts';
import { memoize } from './memo.ts';
import { RangeIndex } from './ranges.ts';

const NONE: readonly string[] = [];
const indexOf = memoize((merges: readonly string[]): RangeIndex<CellRange> => new RangeIndex(merges.flatMap((name) => {
  const range = parseRange(name);
  return range ? [{ range, value: range }] : [];
})));

export const mergesOf = ({ merges = NONE }: Pick<Sheet, 'merges'>): RangeIndex<CellRange> => indexOf(merges);

export const mergeAt = (sheet: Pick<Sheet, 'merges'>, row: number, column: number): CellRange | undefined => mergesOf(sheet).at(row, column)[0]?.value;
