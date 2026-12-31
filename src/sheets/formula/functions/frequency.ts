// FREQUENCY returns one count for each numeric limit in the original order, followed by
// the count above all limits. In a union of ranges even repeated areas retain their places.
import type { CellError } from '../../model.ts';
import { type At, fnAt, present, rawArray } from '../signature.ts';
import { isError, Lambda, Matrix, Reference, type Result, roomFor, VALUE, type Value } from '../values.ts';

function limitsOf(given: Result, { book }: At): number[] {
  // A numeric tail in a computed matrix also supplies limits, including at the end of each short row.
  if (given instanceof Matrix && !given.isFull && typeof given.rest === 'number') {
    const limits = roomFor<number>(given.rows, given.columns);
    let n = 0;
    for (let r = 0; r < given.rows; r++) for (let c = 0; c < given.columns; c++) {
      const value = given.at(r, c);
      if (typeof value === 'number') limits[n++] = value;
    }
    limits.length = n;
    return limits;
  }
  const limits: number[] = [];
  const take = (value: Value): void => { if (typeof value === 'number') limits.push(value); };
  if (given instanceof Reference) {
    for (const area of given.areas) {
      if (area.left === area.right || area.top === area.bottom) book.each(area, take);
      else {
        // each visits one column at a time. Sort only the populated bins into row order.
        const entries: { row: number; value: number }[] = [];
        book.each(area, (value, row) => { if (typeof value === 'number') entries.push({ row, value }); });
        for (const entry of entries.sort((a, b) => a.row - b.row)) limits.push(entry.value);
      }
    }
  } else if (given instanceof Matrix) given.values.forEach(take);
  else if (typeof given === 'number') limits.push(given);
  return limits;
}

const source = present({ ...rawArray, errors: false });
export const frequency = fnAt([{ ...source, whole: true }, source], (at, data, given) => {
  if (data instanceof Lambda || given instanceof Lambda) return VALUE;
  const limits = limitsOf(given, at);
  if (!limits.length) limits.push(0);

  // Sorting the indices is stable, so the first of several equal limits gets the count.
  // Stream the data through the bins without allocating or sorting a second list.
  const order = limits.map((_, i) => i).sort((a, b) => limits[a]! - limits[b]!);
  const counts = roomFor<number>(limits.length + 1, 1).fill(0);
  const count = (value: number, times = 1): void => {
    let low = 0, high = order.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (limits[order[mid]!]! < value) low = mid + 1;
      else high = mid;
    }
    counts[order[low] ?? limits.length]! += times;
  };
  if (data instanceof Reference) {
    for (const area of data.areas) {
      let first = Infinity, failure: CellError | undefined;
      at.book.each(area, (value, row) => {
        if (typeof value === 'number') count(value);
        else if (isError(value) && row < first) {
          first = row;
          failure = value;
          return row === area.top;
        }
        return false;
      });
      if (failure) return failure;
    }
  } else if (data instanceof Matrix) {
    for (const value of data.values) {
      if (typeof value === 'number') count(value);
      else if (isError(value)) return value;
    }
    if (!data.isFull) {
      if (isError(data.rest)) return data.rest;
      if (typeof data.rest === 'number') count(data.rest, data.size - data.values.length);
    }
  } else if (typeof data === 'number') count(data);
  return Matrix.column(counts);
});
