// What some conditional formats have to know about all the cells they are for: the largest, the average, which occur twice.
// Looked up once and kept for as long as the values stay.
import { type CellRange, WHOLE_SHEET } from '../../grid.ts';
import type { Scalar, Sheet } from '../../model.ts';
import { bounds, intersection, rangesName } from '../../refs.ts';
import type { CellSource } from '../environment.ts';

export interface Statistics {
  readonly numbers: Float64Array;          // sorted
  readonly average: number;
  readonly deviation: number;              // of the whole population
}

function* valuesIn(cells: CellSource, sheets: readonly Sheet[], sheet: number, ranges: readonly CellRange[]): Generator<Scalar> {
  const { grid } = sheets[sheet]!, { used } = grid;
  for (const range of ranges) {
    const part = used && intersection(range, used);
    if (!part) continue;
    for (const [row, column] of grid.cells(part)) {
      const value = cells.value(sheet, row, column);
      if (value !== undefined && value !== '') yield value;
    }
  }
}

const areaOf = (sheet: number, ranges: readonly CellRange[]) => ({ sheet, ...(bounds(ranges) ?? WHOLE_SHEET) });

export const statisticsOf = (cells: CellSource, sheets: readonly Sheet[], sheet: number, ranges: readonly CellRange[]): Statistics =>
  cells.remember(areaOf(sheet, ranges), `statistics ${rangesName(ranges)}`, () => {
    const numbers: number[] = [];
    let sum = 0;
    for (const value of valuesIn(cells, sheets, sheet, ranges)) {
      if (typeof value !== 'number') continue;
      numbers.push(value);
      sum += value;
    }
    const average = numbers.length ? sum / numbers.length : 0;
    const deviation = numbers.length ? Math.sqrt(numbers.reduce((total, value) => total + (value - average) ** 2, 0) / numbers.length) : 0;
    return { numbers: Float64Array.from(numbers).sort(), average, deviation };
  });

export const countKey = (value: Scalar): string => (typeof value === 'object' ? value.error : typeof value === 'string' ? `"${value.toLowerCase()}` : String(value));

// How often each value occurs.
export const countsOf = (cells: CellSource, sheets: readonly Sheet[], sheet: number, ranges: readonly CellRange[]): ReadonlyMap<string, number> =>
  cells.remember(areaOf(sheet, ranges), `counts ${rangesName(ranges)}`, () => {
    const counts = new Map<string, number>();
    for (const value of valuesIn(cells, sheets, sheet, ranges)) {
      const key = countKey(value);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  });

// As PERCENTILE.INC: between two numbers, in proportion. `at` is 0 to 1.
export function percentile(sorted: ArrayLike<number>, at: number): number {
  if (!sorted.length) return 0;
  const place = Math.min(1, Math.max(0, at)) * (sorted.length - 1), low = Math.floor(place);
  return sorted[low]! + (place - low) * ((sorted[low + 1] ?? sorted[low]!) - sorted[low]!);
}
