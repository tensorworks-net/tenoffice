// From one kind of value to another, and which of two comes first, the way Excel sees it.
import type { CellError } from '../model.ts';
import { isDateFormat, readNumber } from './input.ts';
import { isError, VALUE, type Value } from './values.ts';

export const LONGEST_NUMBER = 255;         // as text, spaces and all

export function toNumber(value: Value, date1904 = false): number | CellError {
  switch (typeof value) {
    case 'number': return value;
    case 'boolean': return value ? 1 : 0;
    case 'string': {
      // Excel accepts ordinary spaces around numbers but rejects tabs, line breaks and nonbreaking spaces.
      if (value.length > LONGEST_NUMBER || /[^\S ]/.test(value)) return VALUE;
      const found = readNumber(value, date1904);
      // ' 10 ' computes as 10, but ' 1/2/2024 ' does not as a date.
      return !found || (isDateFormat(found.format) && value !== value.trim()) ? VALUE : found.value;
    }
    default: return value ?? 0;
  }
}

export function toText(value: Value): string | CellError {
  switch (typeof value) {
    case 'string': return value;
    case 'number': return numberText(value);
    case 'boolean': return value ? 'TRUE' : 'FALSE';
    default: return value ?? '';
  }
}

export function toLogical(value: Value): boolean | CellError {
  switch (typeof value) {
    case 'boolean': return value;
    case 'number': return value !== 0;
    case 'string': {
      const upper = value.toUpperCase();
      return upper === 'TRUE' ? true : upper === 'FALSE' ? false : VALUE;
    }
    default: return value ?? false;
  }
}

// A number with the 15 digits that Excel keeps of it.
export const round15 = (value: number): number => Number(value.toPrecision(15));

// Where the last thing a formula does is to add or subtract, Excel takes a result for 0 that is 50 powers of two or more
// below the last number: only its last three bits are left then. SUM does so with the last number it adds.
export const orNothing = (sum: number, last: number): number =>
  (Math.abs(sum) < Math.abs(last) * 2 ** -49 && exponentOf(last) - exponentOf(sum) >= 50 ? 0 : sum);
const view = new DataView(new ArrayBuffer(8));
const exponentOf = (value: number): number => {
  view.setFloat64(0, value);
  return (view.getUint16(0) >> 4) & 0x7ff;
};

// Excel allows one more digit in a component of a complex result than in ordinary concatenation.
export function numberText(value: number, mode: 'text' | 'complex' = 'text'): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value === 0 ? 0 : value);
  // In concatenation a large exponent can also take the place of the last significant digit.
  const magnitude = Math.abs(value);
  const short = mode === 'text' && (magnitude >= 1e99 || magnitude < 1e-98);
  const [digits, power] = value.toExponential(short ? 13 : 14).split('e') as [string, string];
  const mantissa = digits.includes('.') ? digits.replace(/(?:\.|(?<![.0]))0+$/, '') : digits;
  const exponent = Number(power);
  const kept = mantissa.replace(/[-.]/g, ''), count = kept.length;
  const width = mode === 'complex' ? 20 : 19;
  if (exponent > width || count - exponent > width) {
    return `${mantissa}E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  }
  return exponent >= 15 ? (value < 0 ? '-' : '') + kept.padEnd(exponent + 1, '0') : round15(value).toFixed(Math.min(100, Math.max(0, count - 1 - exponent)));
}

// ---- comparing ----

// 0.1+0.2=0.3 is true: numbers are the same if their first 15 digits are.
function compareNumbers(a: number, b: number): number {
  if (a === b) return 0;
  if (Math.abs(a - b) < Math.abs(a) * 1e-14 && round15(a) === round15(b)) return 0;
  return a < b ? -1 : 1;
}

const collator = new Intl.Collator('en', { sensitivity: 'accent' });
const SIMPLE = /^[a-z0-9 ]*$/i;
const mark = (character: string | undefined): number => character === '-' ? 2 : character === "'" ? 1 : 0;

export const sameText = (a: string, b: string): boolean => a === b || (a.length === b.length && a.toLowerCase() === b.toLowerCase());
export function compareText(a: string, b: string): number {
  if (sameText(a, b)) return 0;
  if (SIMPLE.test(a) && SIMPLE.test(b)) return a.toLowerCase() < b.toLowerCase() ? -1 : 1;
  // Excel compares words first. Apostrophes and hyphens break ties, starting with the earliest mark.
  if (/['-]/.test(a) || /['-]/.test(b)) {
    const order = collator.compare(a.replaceAll(/['-]/g, ''), b.replaceAll(/['-]/g, ''));
    if (order) return order;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const difference = mark(a[i]) - mark(b[i]);
      if (difference) return Math.sign(difference);
    }
  }
  return collator.compare(a, b) || (a < b ? -1 : 1);
}

const rank = (value: Value): number => (typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : typeof value === 'boolean' ? 2 : 3);

// Numbers come before text, text before FALSE, FALSE before TRUE. An empty cell is 0, '' or FALSE, as the other needs.
export function compare(a: Value, b: Value): number {
  if (typeof a === 'number' && typeof b === 'number') return compareNumbers(a, b);
  if (a === null) a = b === null ? 0 : typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  if (typeof a === 'number' && typeof b === 'number') return compareNumbers(a, b);
  if (typeof a === 'string' && typeof b === 'string') return compareText(a, b);
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return Math.sign(rank(a) - rank(b));
}

export const same = (a: Value, b: Value): boolean =>
  typeof a === 'string' && typeof b === 'string' ? sameText(a, b) : !isError(a) && !isError(b) && compare(a, b) === 0;

// The same text for values that count as the same.
export const keyText = (value: Value): string =>
  (typeof value === 'number' ? `n${round15(value)}` : typeof value === 'string' ? `t${value.toLowerCase()}` : isError(value) ? value.error : String(value));
