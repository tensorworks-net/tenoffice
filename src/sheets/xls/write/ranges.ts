// Ranges of cells in records: edges in two bytes each, rows first (Ref8U), and lists of them with their number (SqRefU).
import type { CellRange } from '../../grid.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';

export const LAST_ROW = 0xffff, LAST_COLUMN = 0xff;

export const fits = ({ top, left }: CellRange): boolean => top <= LAST_ROW && left <= LAST_COLUMN;

// Whether no more than one cell is left of it where the format ends.
export const isCell = ({ top, bottom, left, right }: CellRange): boolean =>
  Math.min(bottom, LAST_ROW) === top && Math.min(right, LAST_COLUMN) === left;

export const writeRange = (out: Writer, { top, bottom, left, right }: CellRange): Writer =>
  out.u16(top).u16(Math.min(bottom, LAST_ROW)).u16(left).u16(Math.min(right, LAST_COLUMN));

export function writeRanges(out: Writer, ranges: readonly CellRange[], counted = true): Writer {
  const kept = ranges.filter(fits);
  if (counted) out.u16(kept.length);
  for (const range of kept) writeRange(out, range);
  return out;
}
