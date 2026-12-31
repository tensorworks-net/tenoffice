// What a formula comes to. Lengths are inches, angles radians, times days, all of them plain numbers: what they are shown
// in is said by the cell. Colors are texts, '#RRGGBB', as cells have them.
import { currencyText, type Currency } from './currency.ts';
import { toNumber } from './units.ts';

export type Value = number | string | boolean | Point | Curve | Currency;

export interface Point { readonly x: number; readonly y: number }

// What POLYLINE and NURBS give, for one row of a geometry: all of their arguments, in order.
export interface Curve { readonly curve: 'POLYLINE' | 'NURBS'; readonly numbers: readonly number[] }

export type ErrorCode = '#NULL!' | '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#NUM!' | '#N/A';

// Thrown, for what has an error in it is one. There is one of each: they say nothing about where.
export class FormulaError extends Error {
  readonly code: ErrorCode | undefined;    // undefined: nothing is wrong, but this library does not know the answer

  constructor(code: ErrorCode | undefined) {
    super(code ?? 'Not supported');
    this.code = code;
  }
}

const errors = new Map<ErrorCode | undefined, FormulaError>();
export function errorOf(code: ErrorCode | undefined): FormulaError {
  let error = errors.get(code);
  if (!error) errors.set(code, error = new FormulaError(code));
  return error;
}
export const unknown = (): FormulaError => errorOf(undefined);

export const isCurrency = (value: Value): value is Currency => typeof value === 'object' && 'currency' in value;
export const isPoint = (value: Value): value is Point => typeof value === 'object' && 'x' in value;
export const isCurve = (value: Value): value is Curve => typeof value === 'object' && 'curve' in value;

export function numberOf(value: Value): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (isCurrency(value)) return Number(value.amount) / 10_000;
  if (typeof value === 'string') {
    const number = toNumber(value);
    if (number !== undefined) return number;
  }
  throw errorOf('#VALUE!');
}

export const integerOf = (value: Value): number => Math.trunc(numberOf(value));
export const booleanOf = (value: Value): boolean => (typeof value === 'boolean' ? value : numberOf(value) !== 0);

// As it is written, without a unit: fifteen digits, as Visio shows them.
export function textOf(value: Value): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(Number(value.toPrecision(15)));
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (isCurrency(value)) return currencyText(value);
  return isPoint(value) ? `PNT(${value.x},${value.y})` : `${value.curve}(${value.numbers.join(',')})`;
}

// ---- in cells ----

export const rounded = (value: number): number => (Number.isInteger(value) && Math.abs(value) < 1e15 ? value : Number(value.toPrecision(15))) || 0;

// A value the way that a file has it.
export function cellValue(value: Value, unit?: string): number | string {
  if (typeof value === 'number') return unit === 'DATE' ? new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86_400) * 1000).toISOString().slice(0, 19) : rounded(value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  return typeof value === 'string' ? value : textOf(value);
}
