// Numbers of Lotus 1-2-3 and how they are shown. Besides doubles it has numbers of ten bytes, as the processor calculates with
// them, and three short forms for those that need no more.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import type { Scalar } from '../model.ts';
import { NOT_AVAILABLE, WRONG } from './book.ts';

// NA and ERR are infinite: the one below, the other above.
export const double = (value: number): Scalar => (Number.isFinite(value) ? value + 0 : value === -Infinity ? NOT_AVAILABLE : WRONG);

export function extended(record: Reader): Scalar {
  const low = record.u32(), high = record.u32(), top = record.u16(), exponent = top & 0x7fff;
  if (exponent === 0x7fff) return high === 0xd0000000 ? NOT_AVAILABLE : WRONG;
  // In two steps, for the first alone could leave nothing of a small number
  const value = (high * 2 ** 32 + low) * 2 ** -63 * 2 ** (exponent - 16383);
  return (top & 0x8000 ? -value : value) + 0;
}

// Two bytes: a whole number, or a smaller one and what to multiply or to divide it by.
const TIMES = [5000, 500], PARTS = [20, 200, 2000, 20_000, 16, 64];
export function small(value: number): number {
  const signed = value & 0x8000 ? value - 0x10000 : value, digits = signed >> 4, scale = (value >> 1) & 7;
  if (!(value & 1)) return signed >> 1;
  return scale < TIMES.length ? digits * TIMES[scale]! : digits / PARTS[scale - TIMES.length]!;
}

// Four bytes: a whole number, and the tens to multiply it with or to divide it by.
export function packed(value: number): number {
  const digits = value >>> 6, tens = 10 ** (value & 15), size = value & 0x10 ? digits / tens : digits * tens;
  return (value & 0x20 ? -size : size) + 0;
}

// ---- formats ----

const GENERAL = 1;
const SPECIAL: Readonly<Record<number, string>> = {
  2: 'dd-mmm-yy', 3: 'dd-mmm', 4: 'mmm-yy', 6: ';;;', 7: 'h:mm:ss AM/PM', 8: 'h:mm AM/PM', 9: 'mm/dd/yy', 10: 'mm/dd', 11: 'hh:mm:ss', 12: 'hh:mm',
};
export const DEFAULT = 0x7f;

// The byte that every cell has: in its upper half the kind, in the lower how many decimals. Undefined for General, and for what
// is no format of numbers: a bar of plus signs, the text of the formula.
export function numberOf(format: number): string | undefined {
  const low = format & 15, places = low ? `.${'0'.repeat(low)}` : '';
  switch ((format >> 4) & 7) {
    case 0: return `0${places}`;
    case 1: return `0${places}E+00`;
    case 2: return `$#,##0${places}_);($#,##0${places})`;
    case 3: return `0${places}%`;
    case 4: return `#,##0${places}_);(#,##0${places})`;
    case 7: return low === GENERAL ? undefined : SPECIAL[low];
    default: return undefined;
  }
}
