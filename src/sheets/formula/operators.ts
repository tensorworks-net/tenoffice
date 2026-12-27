// What operators do with values, and with each value of an array.
import type { BinaryOperator } from './ast.ts';
import { toNumber } from './coerce.ts';
import { type At, settle } from './signature.ts';
import { CALC, contains, DIV0, Lambda, Matrix, NUM, type Reference, type Result, VALUE, type Value, zip } from './values.ts';

// The value of a range where it crosses the formula's row or column, or both if it has several of both.
export function crossing(result: Reference, at: At): Value {
  const [area] = result.areas;
  if (!area || result.areas.length > 1) return VALUE;
  const row = area.top === area.bottom ? area.top : at.row, column = area.left === area.right ? area.left : at.column;
  return contains(area, area.sheet, row, column) ? at.book.read(area.sheet, row, column) : VALUE;
}

export const ARITHMETIC: Partial<Record<BinaryOperator, (a: number, b: number) => Value>> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => (b === 0 ? DIV0 : a / b),
  '^': power,
};
// Up to this limit Excel uses successive squares and takes the reciprocal last for negative exponents.
// Rounding at each step matters for EFFECT and at the boundary between two binomial quantiles.
const POWER_LIMIT = 0xffff_ffff;
export function raised(base: number, exponent: number): number {
  const magnitude = Math.abs(exponent);
  if (!Number.isInteger(exponent) || magnitude >= POWER_LIMIT) return base ** exponent;
  let value = 1;
  for (let n = magnitude; n; n >>>= 1) {
    if (n & 1) value *= base;
    base *= base;
  }
  // Excel has no subnormal numbers. A zero denominator gives #DIV/0! even when the reciprocal would fit.
  if (Math.abs(value) < 2 ** -1022) value = 0;
  return exponent < 0 ? 1 / value : value;
}
export function power(a: number, b: number): Value {
  if (a === 0 && b <= 0) return b === 0 ? NUM : DIV0;
  if (a < 0 && Math.abs(b) >= POWER_LIMIT) return NUM;
  const result = raised(a, b);
  if (Number.isNaN(result) && a < 0) {     // of the roots of negative numbers there are only the odd ones: (-8)^(1/3)
    const root = Math.round(1 / b);
    return root % 2 && Math.abs(1 / b - root) < 1e-9 ? -((-a) ** b) : NUM;
  }
  if (b < 0 && !Number.isFinite(result)) return DIV0;
  return Math.abs(result) < 2 ** -1022 ? 0 : result;
}

export const COMPARISONS: Partial<Record<BinaryOperator, (order: number) => boolean>> = {
  '=': (order) => order === 0,
  '<>': (order) => order !== 0,
  '<': (order) => order < 0,
  '<=': (order) => order <= 0,
  '>': (order) => order > 0,
  '>=': (order) => order >= 0,
};

export function each(result: Result, change: (value: Value) => Value): Result {
  if (result instanceof Matrix) return result.map(change);
  return result instanceof Lambda ? CALC : change((result as Value | undefined) ?? null);
}

export function combine(a: Result, b: Result, change: (a: Value, b: Value) => Value): Result {
  if (a instanceof Matrix || b instanceof Matrix) {
    if (a instanceof Lambda || b instanceof Lambda) return CALC;
    return zip([asMatrix(a), asMatrix(b)], ([x, y]) => change(x!, y!));
  }
  if (a instanceof Lambda || b instanceof Lambda) return CALC;
  return change((a as Value | undefined) ?? null, (b as Value | undefined) ?? null);
}
const asMatrix = (result: Result): Matrix => (result instanceof Matrix ? result : new Matrix(1, 1, [(result as Value | undefined) ?? null]));

export function arithmetic(a: Result, b: Result, calculate: (a: number, b: number) => Value, at: At): Result {
  if (typeof a === 'number' && typeof b === 'number') return settle(calculate(a, b));
  return combine(a, b, (x, y) => {
    const left = toNumber(x, at.book.date1904);
    if (typeof left !== 'number') return left;
    const right = toNumber(y, at.book.date1904);
    return typeof right === 'number' ? (settle(calculate(left, right)) as Value) : right;
  });
}
