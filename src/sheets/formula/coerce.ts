// From one kind of value to another, and which of two comes first, the way Excel sees it.
import type { CellError } from '../model.ts';
import { readNumber } from './input.ts';
import { isError, VALUE, type Value } from './values.ts';

export function toNumber(value: Value, date1904 = false): number | CellError {
  switch (typeof value) {
    case 'number': return value;
    case 'boolean': return value ? 1 : 0;
    case 'string': return readNumber(value, date1904)?.value ?? VALUE;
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

// As it is joined to text: up to 20 places are written out, beyond that it takes an exponent.
export function numberText(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value === 0 ? 0 : value);
  const [digits, power] = value.toExponential(14).split('e') as [string, string];
  const mantissa = digits.includes('.') ? digits.replace(/\.?0+$/, '') : digits;
  const exponent = Number(power);
  const count = mantissa.replace(/[-.]/g, '').length;
  if (exponent > 20 || (exponent < -4 && count - exponent > 20)) {
    return `${mantissa}E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  }
  return exponent >= 15 ? BigInt(round15(value)).toString() : round15(value).toFixed(Math.min(100, Math.max(0, count - 1 - exponent)));
}

// ---- comparing ----

// 0.1+0.2=0.3 is true: numbers are the same if their first 15 digits are.
export function compareNumbers(a: number, b: number): number {
  if (a === b) return 0;
  if (Math.abs(a - b) < Math.abs(a) * 1e-14 && round15(a) === round15(b)) return 0;
  return a < b ? -1 : 1;
}

const collator = new Intl.Collator('en', { sensitivity: 'accent' });
const SIMPLE = /^[a-z0-9 ]*$/i;

export const sameText = (a: string, b: string): boolean => a === b || (a.length === b.length && a.toLowerCase() === b.toLowerCase());
export function compareText(a: string, b: string): number {
  if (sameText(a, b)) return 0;
  if (SIMPLE.test(a) && SIMPLE.test(b)) return a.toLowerCase() < b.toLowerCase() ? -1 : 1;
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
