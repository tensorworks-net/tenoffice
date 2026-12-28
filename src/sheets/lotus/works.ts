// What Microsoft Works added to the format of Lotus 1-2-3. For DOS a record after a cell says how it looks; for Windows cells
// have the number of a style, like the biff of Excel, and text has no sign for its side.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { fromRk } from '../../core/ole/biff/values.ts';
import type { Scalar } from '../model.ts';
import { double, numberOf } from './numbers.ts';
import { untilZero } from './text.ts';

export const WORKS = { first: 0x5400, end: 0x5500, look: 0x5402, style: 0x545a, short: 0x545b } as const;

const TIMES = ['h:mm AM/PM', 'h:mm:ss AM/PM', 'hh:mm', 'hh:mm:ss'];
const DATES = ['m/d/yy', 'mmmm d, yyyy', 'm/yy', 'mmmm yyyy', 'm/d', 'mmmm d', 'm', 'mmmm'];
const GENERAL = 5, DATE = 6, LEADING_ZEROS = 10, FRACTION = 12;

// Numbers of other kinds are as in Lotus' own byte, which every cell for DOS has as well.
export function dosNumber(look: number, more: number): string | undefined {
  const kind = look >> 5, which = (more >> 2) & 7;
  return kind === GENERAL ? TIMES[which - 2] : kind === DATE ? DATES[which] : undefined;
}

export function styleOfWorks(record: Reader): string | undefined {
  const look = record.u8(), more = record.u8(), kind = look & 15, which = look >> 5;
  if (kind === GENERAL) return TIMES[which - 2];
  if (kind === DATE) return DATES[which]!.replace(/\byy\b/, which === 6 ? 'yy' : 'yyyy');
  if (kind === LEADING_ZEROS) return '0'.repeat(which + 1);
  if (kind === FRACTION) return '# ??/??';
  // Percent and commas have changed their places with Lotus'
  return kind < GENERAL ? numberOf(kind * 16 + which + (more & 1 ? 8 : 0)) : undefined;
}

export interface WorksCell { readonly row: number; readonly column: number; readonly value?: Scalar; readonly number?: string }

export function cellOfWorks(type: number, record: Reader, textOf: (bytes: Uint8Array) => string, styles: readonly (string | undefined)[]): WorksCell {
  const column = record.u16() & 0xff, row = record.u16(), number = styles[record.u16()];
  const value = type === 0x0d ? record.i16() : type === WORKS.short ? fromRk(record.u32())
    : type === 0x0f || type === 0x33 ? textOf(untilZero(record.bytes(record.left))) : double(record.f64());
  return { row, column, value, ...(number !== undefined && { number }) };
}
