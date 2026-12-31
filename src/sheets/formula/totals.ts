// Running totals such as SUM(A$1:A5) filled down a column. Formulas may be evaluated from either end or first in
// the middle of the sheet. Remember a subtotal every few rows so a shorter range can resume from just above its end.
// Adding block totals instead would change the order of additions and therefore the results of some sums.
import { MAX_ROWS } from '../grid.ts';
import type { CellError } from '../model.ts';
import type { Book } from './signature.ts';
import { type Area, isError } from './values.ts';

export interface Totals { readonly count: number; readonly sum: number; readonly last: number; readonly least: number; readonly greatest: number }

const STEP = 64;
interface PartialSum extends Totals {
  readonly row: number;
  readonly truths: number;                // AND, OR and XOR count logical cells as well as numbers
  readonly falsehoods: number;
  readonly occupied: number;              // COUNTA includes errors and empty strings
  readonly nonblank: number;              // COUNTBLANK treats empty strings as blanks
}
interface Column {
  readonly top: number;
  readonly partials: PartialSum[];
  latest?: PartialSum;
  failure?: { readonly row: number; readonly error: CellError };
}

// The last subtotal at or above this row. Empty stretches need no entries.
function before({ partials, latest }: Column, row: number): PartialSum {
  const newest = partials.at(-1)!;
  if (newest.row <= row) return latest && newest.row < latest.row && latest.row <= row ? latest : newest;
  let low = 0, high = partials.length;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (partials[mid]!.row <= row) low = mid;
    else high = mid;
  }
  const partial = partials[low]!;
  return latest && partial.row < latest.row && latest.row <= row ? latest : partial;
}

// Missing cells of a closed external workbook can stand for #REF! before the first stored value.
export function longColumn(book: Book, area: Area): boolean {
  return area.left === area.right && area.bottom - area.top >= STEP && area.sheet < book.workbook.sheets.length;
}

export function columnCounts(book: Book, area: Area): PartialSum | undefined {
  return longColumn(book, area) ? columnTotals(book, area, true) : undefined;
}

// Counts see past errors. Remember the first one for sums even if a count came first.
export function columnTotals(book: Book, area: Area, countOnly: true): PartialSum;
export function columnTotals(book: Book, area: Area): PartialSum | CellError;
export function columnTotals(book: Book, area: Area, countOnly = false): PartialSum | CellError {
  const { top, bottom } = area;
  // A different first row starts another series. Keep only the last few per column, even in a sliding window.
  const columns = book.remember({ ...area, top: 0, bottom: MAX_ROWS - 1 }, 'column totals', (): Column[] => []);
  let series = columns.find((one) => one.top === top);
  if (!series) {
    series = { top, partials: [{ row: top - 1, count: 0, truths: 0, falsehoods: 0, occupied: 0, nonblank: 0, sum: 0, last: 0, least: Infinity, greatest: -Infinity }] };
    if (columns.length === 4) columns.shift();
    columns.push(series);
  }
  if (!countOnly && series.failure && series.failure.row <= bottom) return series.failure.error;
  const start = before(series, bottom);
  if (start.row === bottom) return start;
  let { sum, count, truths, falsehoods, occupied, nonblank, last, least, greatest } = start;
  const { partials } = series;
  let next = partials.at(-1)!.row + STEP;
  let error: CellError | undefined;
  book.each({ ...area, top: start.row + 1 }, (value, row) => {
    occupied++;
    if (value !== '') nonblank++;
    if (typeof value === 'number' || typeof value === 'boolean') {
      if (value) truths++;
      else falsehoods++;
    }
    if (typeof value === 'number') {
      count++;
      sum += value;
      last = value;
      if (value < least) least = value;
      if (value > greatest) greatest = value;
    } else if (isError(value)) {
      series.failure ??= { row, error: value };
      if (!countOnly) {
        error = value;
        return true;
      }
    }
    if (row >= next) {
      partials.push({ row, sum, count, truths, falsehoods, occupied, nonblank, last, least, greatest });
      next = row + STEP;
    }
    return false;
  });
  if (error) return error;
  series.latest = { row: bottom, sum, count, truths, falsehoods, occupied, nonblank, last, least, greatest };
  return series.latest;
}
