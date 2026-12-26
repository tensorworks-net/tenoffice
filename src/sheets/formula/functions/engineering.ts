// Engineering: numbers in other bases, bits, units, complex numbers, Bessel and error functions.
import type { CellError } from '../../model.ts';
import { besselI, besselJ, besselK, besselY } from '../numeric/bessel.ts';
import { erf, erfc } from '../numeric/special.ts';
import { numberText, toNumber } from '../coerce.ts';
import {
  any, type At, dereference, eachValue, type Functions, fn, fnAt, integer, number, omittable, optional, type Param, raw, refusingAll, text, toolPak, variadicAt,
} from '../signature.ts';
import { isError, NA, NUM, Reference, type Result, VALUE, type Value } from '../values.ts';
import { findUnit } from './units.ts';

// ---- bases: ten digits, of which the first says whether the number is negative ----

const NAMES: Readonly<Record<number, RegExp>> = { 2: /^[01]{0,10}$/, 8: /^[0-7]{0,10}$/, 16: /^[0-9a-f]{0,10}$/i };
function toDecimal(source: string, base: number): number | CellError {
  if (!NAMES[base]!.test(source)) return NUM;
  const value = source === '' ? 0 : parseInt(source, base), all = base ** 10;
  return source.length === 10 && value >= all / 2 ? value - all : value;
}
function fromDecimal(value: number, base: number, places?: number): string | CellError {
  const all = base ** 10;
  if (value < -all / 2 || value >= all / 2) return NUM;
  if (value < 0) return (all + value).toString(base).toUpperCase();
  const digits = value.toString(base).toUpperCase();
  return places !== undefined && digits.length > places ? NUM : digits.padStart(places ?? 0, '0');
}
const digitsOf = (value: Value): string | CellError => (typeof value === 'boolean' ? VALUE : isError(value) ? value : typeof value === 'number' ? String(value) : value ?? '');
const reading = (base: number) => fn([any], (value) => {
  const digits = digitsOf(value);
  return typeof digits === 'string' ? toDecimal(digits, base) : digits;
});
// The places come first: DEC2BIN("x",0) is #NUM!.
const fits = (places = 1): boolean => places >= 1 && places <= 10;
const converting = (from: number, to: number) => fn([any, optional(integer)], (value, places) => {
  if (!fits(places)) return NUM;
  const digits = digitsOf(value);
  const decimal = typeof digits === 'string' ? toDecimal(digits, from) : digits;
  return typeof decimal === 'number' ? fromDecimal(decimal, to, places) : decimal;
});
const writing = (to: number) => fnAt([any, optional(integer)], (at, value, places) => {
  if (!fits(places)) return NUM;
  const number = integer.convert(value, at);
  return typeof number === 'number' ? fromDecimal(number, to, places) : number;
});

const bits = (work: (a: bigint, b: bigint) => bigint) => fn([number, number], (a, b) =>
  ([a, b].every((value) => Number.isInteger(value) && value >= 0 && value < 2 ** 48) ? Number(work(BigInt(a), BigInt(b))) : NUM));
const shift = (left: boolean) => fn([number, integer], (value, count) => {
  if (value === 0) return 0;
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** 48 || Math.abs(count) > 53) return NUM;
  const result = Math.floor(value * 2 ** (left ? count : -count));
  return result < 2 ** 48 ? result : NUM;
});

// ---- complex numbers ----

interface Complex { readonly re: number; readonly im: number; readonly unit?: 'i' | 'j' }

// Excel reads the numbers in it as it does others, with spaces behind their signs and with thousands: "1 - 1,000 i". A sign
// of its own has to be next to the i.
const NUMBER = String.raw`(?:\d+(?:\.\d*)?|\d{1,3}(?:,\d{3})+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const COMPLEX = new RegExp(String.raw`^(?:([+-]?\s*${NUMBER})\s*(?=[+-]|$))?(?:([+-]?(?:\s*${NUMBER}\s*)?)([ij]))?$`);
const partOf = (text: string): number => Number(/\d/.test(text) ? text.replace(/[\s,]/g, '') : `${text}1`);
function readComplex(value: Value): Complex | CellError {
  if (typeof value === 'number') return { re: value, im: 0 };
  if (value === null) return { re: 0, im: 0 };
  if (typeof value !== 'string') return isError(value) ? value : VALUE;
  const [, re, im, unit] = value.trim().match(COMPLEX) ?? [];
  if (re === undefined && im === undefined) {
    const number = /.[+-]/.test(value) ? undefined : toNumber(value, false); // '10:30', '12%'
    return typeof number === 'number' ? { re: number, im: 0 } : NUM;
  }
  return { re: partOf(re ?? '0'), im: partOf(im ?? '0'), ...(unit && { unit: unit as 'i' | 'j' }) };
}
function writeComplex({ re, im, unit = 'i' }: Complex): string | CellError {
  if (!Number.isFinite(re) || !Number.isFinite(im)) return NUM;
  const size = numberText(im);
  if (im === 0) return numberText(re);
  const imaginary = `${size === '1' ? '' : size === '-1' ? '-' : size}${unit}`;
  return re === 0 ? imaginary : `${numberText(re)}${im > 0 ? '+' : ''}${imaginary}`;
}

const c = (re: number, im: number): Complex => ({ re, im });
const ONE = c(1, 0);
const plus = (a: Complex, b: Complex): Complex => c(a.re + b.re, a.im + b.im);
const times = (a: Complex, b: Complex): Complex => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const over = (a: Complex, b: Complex): Complex => {
  const size = b.re * b.re + b.im * b.im;
  return c((a.re * b.re + a.im * b.im) / size, (a.im * b.re - a.re * b.im) / size);
};
const size = ({ re, im }: Complex): number => Math.hypot(re, im);
const angle = ({ re, im }: Complex): number => Math.atan2(im, re);
const polar = (radius: number, phi: number): Complex => c(radius * Math.cos(phi), radius * Math.sin(phi));
const cos = ({ re, im }: Complex): Complex => c(Math.cos(re) * Math.cosh(im), -Math.sin(re) * Math.sinh(im));
const sin = ({ re, im }: Complex): Complex => c(Math.sin(re) * Math.cosh(im), Math.cos(re) * Math.sinh(im));
const cosh = ({ re, im }: Complex): Complex => c(Math.cosh(re) * Math.cos(im), Math.sinh(re) * Math.sin(im));
const sinh = ({ re, im }: Complex): Complex => c(Math.sinh(re) * Math.cos(im), Math.cosh(re) * Math.sin(im));
// The tangent and the cotangent. To divide sine and cosine by each other would cost digits.
const slope = ({ re, im }: Complex, under: number, sign: 1 | -1): Complex => {
  const size = under * under + Math.sinh(im) ** 2;
  return c((Math.sin(re) * Math.cos(re)) / size, (sign * Math.sinh(im) * Math.cosh(im)) / size);
};
const log = (z: Complex, scale = 1): Complex => c(Math.log(size(z)) / scale, angle(z) / scale);

const complex = (work: (z: Complex) => Complex | CellError) => fn([any], (value) => {
  const z = readComplex(value);
  if (isError(z)) return z;
  const result = work(z);
  return isError(result) ? result : writeComplex({ ...result, ...(z.unit && { unit: z.unit }) });
});
const measure = (work: (z: Complex) => number | CellError) => fn([any], (value) => {
  const z = readComplex(value);
  return isError(z) ? z : work(z);
});
const logarithm = (scale: number) => complex((z) => (size(z) === 0 ? NUM : log(z, scale)));

// Both in i or both in j.
const together = (a: Complex, b: Complex): 'i' | 'j' | CellError => (a.unit && b.unit && a.unit !== b.unit ? VALUE : a.unit ?? b.unit ?? 'i');
const twoComplex = (work: (a: Complex, b: Complex) => Complex | CellError) => fn([any, any], (first, second) => {
  const a = readComplex(first), b = readComplex(second);
  if (isError(a)) return a;
  if (isError(b)) return b;
  const unit = together(a, b);
  if (typeof unit !== 'string') return NUM;
  const result = work(a, b);
  return isError(result) ? result : writeComplex({ ...result, unit });
});
// It may not be there at all, but if it has a place, it has to have a value.
const said: Param<number> = { ...number, emptyIsAbsent: false, convert: (result, at) => (result === undefined ? NA : number.convert(result, at)) };
const manyComplex = (work: (a: Complex, b: Complex) => Complex) => variadicAt([], raw, (at: At, ...args: Result[]) => {
  let total: Complex | undefined, failure: CellError | undefined;
  for (const arg of args) {
    if (arg === undefined) continue;
    eachValue(arg instanceof Reference ? dereference(arg, at) : arg, at, (value) => {
      if (failure || value === '') return;
      const z = readComplex(value ?? 0);
      if (isError(z)) return void (failure = z);
      const unit = total ? together(total, z) : z.unit;
      if (isError(unit)) return void (failure = unit);
      total = { ...(total ? work(total, z) : z), ...(unit && (z.unit ?? total?.unit) && { unit }) };
    });
  }
  return failure ?? (total ? writeComplex(total) : 0);
});

const HIGHEST = 10_000;                    // order of a Bessel function that is worth the time
const bessel = (work: (x: number, order: number) => number, positive = false) =>
  fn([number, integer], (x, order) => (order < 0 || order > HIGHEST || (positive && x <= 0) ? NUM : work(x, order)));

export const functions: Functions = {
  BITAND: bits((a, b) => a & b),
  BITOR: bits((a, b) => a | b),
  BITXOR: bits((a, b) => a ^ b),
  BITLSHIFT: shift(true),
  BITRSHIFT: shift(false),
  CONVERT_OOO: fn([number, text, text], convert),
  ...refusingAll({
    IMTAN: complex((z) => slope(z, Math.cos(z.re), 1)),
    IMCOT: complex((z) => (size(z) === 0 ? NUM : slope(z, Math.sin(z.re), -1))),
    IMSEC: complex((z) => over(ONE, cos(z))),
    IMCSC: complex((z) => (size(z) === 0 ? NUM : over(ONE, sin(z)))),
    IMSINH: complex(sinh),
    IMCOSH: complex(cosh),
    IMSECH: complex((z) => over(ONE, cosh(z))),
    IMCSCH: complex((z) => (size(z) === 0 ? NUM : over(ONE, sinh(z)))),
  }),

  ...toolPak({
    BIN2DEC: reading(2),
    OCT2DEC: reading(8),
    HEX2DEC: reading(16),
    DEC2BIN: writing(2),
    DEC2OCT: writing(8),
    DEC2HEX: writing(16),
    BIN2OCT: converting(2, 8),
    BIN2HEX: converting(2, 16),
    OCT2BIN: converting(8, 2),
    OCT2HEX: converting(8, 16),
    HEX2BIN: converting(16, 2),
    HEX2OCT: converting(16, 8),
    DELTA: fn([number, optional(number)], (a, b = 0) => (a === b ? 1 : 0)),
    GESTEP: fn([number, optional(number)], (value, step = 0) => (value >= step ? 1 : 0)),
    CONVERT: fn([number, text, text], convert),
    ERF: fn([number, optional(said)], (low, high) => (high === undefined ? erf(low) : low > 1 && high > 1 ? erfc(low) - erfc(high) : erf(high) - erf(low))),
    ERFC: fn([number], erfc),
    'ERFC.PRECISE': fn([number], erfc),
    'ERF.PRECISE': fn([number], erf),
    BESSELJ: bessel(besselJ),
    BESSELY: bessel(besselY, true),
    BESSELI: bessel(besselI),
    BESSELK: bessel(besselK, true),
    COMPLEX: fn([number, number, omittable(text)], (re, im, unit = 'i') => (unit === 'i' || unit === 'j' || unit === '' ? writeComplex({ re, im, unit: unit || 'i' }) : VALUE)),
    IMREAL: measure(({ re }) => re),
    IMAGINARY: measure(({ im }) => im),
    IMABS: measure(size),
    IMARGUMENT: measure((z) => (size(z) === 0 ? { error: '#DIV/0!' } : angle(z))),
    IMCONJUGATE: complex(({ re, im }) => c(re, -im)),
    IMSUM: manyComplex(plus),
    IMPRODUCT: manyComplex(times),
    IMSUB: twoComplex((a, b) => c(a.re - b.re, a.im - b.im)),
    IMDIV: twoComplex((a, b) => (size(b) === 0 ? NUM : over(a, b))),
    IMPOWER: fn([any, number], (value, power) => {
      const z = readComplex(value);
      if (isError(z)) return z;
      if (size(z) === 0) return power > 0 ? writeComplex(c(0, 0)) : NUM;
      return writeComplex({ ...polar(size(z) ** power, angle(z) * power), ...(z.unit && { unit: z.unit }) });
    }),
    IMSQRT: complex((z) => polar(Math.sqrt(size(z)), angle(z) / 2)),
    IMEXP: complex(({ re, im }) => polar(Math.exp(re), im)),
    IMLN: logarithm(1),
    IMLOG10: logarithm(Math.LN10),
    IMLOG2: logarithm(Math.LN2),
    IMSIN: complex(sin),
    IMCOS: complex(cos),
  }),
};

function convert(value: number, from: string, to: string): Value {
  const a = findUnit(from), b = findUnit(to);
  if (!a || !b || a.kind !== b.kind) return NA;
  if (from === to) return value;
  return a.zero || b.zero ? (value * a.size + a.zero - b.zero) / b.size : value * (a.size / b.size);
}
