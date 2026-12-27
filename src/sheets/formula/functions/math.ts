// Arithmetic, rounding, trigonometry, matrices.
import type { CellError } from '../../model.ts';
import { crossing, power } from '../operators.ts';
import { roundTo, scaled } from '../shown.ts';
import { type At, eachValue, factors, fn, type Functions, floored, integer, logical, matrix, number, numbers, omittable, optional, type Param, raw, rawArray, reference, scalar, text, toMatrix, toolPak, totals, variadic, variadicAt, present, severalCells } from '../signature.ts';
import { orNothing, round15, toNumber } from '../coerce.ts';
import { areaSize, DIV0, isError, Matrix, NA, NUM, Reference, type Result, VALUE, type Value, CALC } from '../values.ts';
import { eliminate, inverse, matrixOf, multiply, numbersOf } from './linear.ts';
import * as series from './series.ts';
import { pairsOf } from './statistics.ts';

const real = (run: (x: number) => number | CellError) => fn([number], run);
// Beyond 2^27 Excel gives up on sines.
const angle = (run: (x: number) => number | CellError) => real((x) => (Math.abs(x) >= 134_217_728 ? NUM : run(x)));
const over = (x: number): number | CellError => (x === 0 ? DIV0 : 1 / x);

const down = (value: number, digits: number): number => scaled(value, digits, Math.floor);
const up = (value: number, digits: number): number => scaled(value, digits, Math.ceil);

// How often `unit` goes into a number, without what binary fractions add to the last digits.
const ratio = (value: number, unit: number): number => Number((value / unit).toPrecision(15));
const steps = (count: number, unit: number): number => Number((count * unit).toPrecision(15));

function ceiling(value: number, unit = value < 0 ? -1 : 1): number | CellError {
  if (value === 0 || unit === 0) return 0;
  return value > 0 && unit < 0 ? NUM : steps(Math.ceil(ratio(value, unit)), unit);
}
function floor(value: number, unit = value < 0 ? -1 : 1): number | CellError {
  if (value === 0) return 0;
  return unit === 0 ? DIV0 : value > 0 && unit < 0 ? NUM : steps(Math.floor(ratio(value, unit)), unit);
}
// `outward`: a negative number is rounded away from zero where it would go towards it, or the other way round.
const ceilingMath = (value: number, unit: number = 1, outward: number = 0): number => {
  const size = Math.abs(unit);
  if (size === 0) return 0;
  return steps(value < 0 && outward ? Math.floor(ratio(value, size)) : Math.ceil(ratio(value, size)), size);
};
const floorMath = (value: number, unit: number = 1, outward: number = 0): number => {
  const size = Math.abs(unit);
  if (size === 0) return 0;
  return steps(value < 0 && outward ? Math.ceil(ratio(value, size)) : Math.floor(ratio(value, size)), size);
};

const awayToEven = (value: number): number => Math.sign(value) * 2 * Math.ceil(Number((Math.abs(value) / 2).toPrecision(15)));
function awayToOdd(value: number): number {
  const size = 2 * Math.ceil((Number(Math.abs(value).toPrecision(15)) - 1) / 2) + 1;
  return (value < 0 ? -1 : 1) * Math.max(1, size);
}

function factorial(n: number): number | CellError {
  if (n < 0 || n > 170) return NUM;
  let result = 1;
  for (let i = 2; i <= n; i++) result *= i;
  return result;
}
// Excel's come from e^x, and end where that does.
const hasPower = (x: number): boolean => Number.isFinite(Math.exp(Math.abs(x)));

export function combinations(n: number, k: number): number | CellError {
  if (n < 0 || n > series.MOST_TRIALS || k < 0 || k > n) return NUM;
  const count = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= count; i++) {
    const next = result * (n - count + i);
    result = Number.isFinite(next) ? next / i : (result / i) * (n - count + i); // the largest results have no room for more
    if (!Number.isFinite(result)) return NUM;
  }
  return result < 2 ** 53 ? Math.round(result) : result;
}

const gcd = (a: number, b: number): number => {
  while (b) [a, b] = [b, a % b];
  return a;
};
// Whole numbers that are not negative, for MULTINOMIAL, GCD and LCM. Unlike elsewhere, text in ranges is read as a number.
const wholes: Param<number[]> = {
  takes: 'range',
  convert: (result, at) => {
    const list: number[] = [];
    let failure: CellError | undefined;
    let count = 0;
    eachValue(result, at, (value) => {
      const number = typeof value === 'boolean' ? VALUE : toNumber(value, at.book.date1904);
      if (typeof number !== 'number') failure ??= number;
      else list.push(Math.floor(number));
      count++;
    });
    // An empty cell says nothing, but among others it is 0.
    const size = result instanceof Reference ? result.areas.reduce((total, area) => total + areaSize(area), 0) : count;
    return failure ?? (size > 1 && size > count ? [...list, 0] : list);
  },
};

// Excel converts every argument before checking for negative or oversized numbers.
const wholeList = (lists: readonly (number[] | undefined)[]): number[] | CellError => {
  const list = lists.flatMap((one) => one ?? []);
  if (!list.length) return VALUE;
  return list.some((value) => value < 0 || value > 2 ** 53) ? NUM : list;
};

// ---- roman ----

const LETTERS = ['I', 'V', 'X', 'L', 'C', 'D', 'M'], WORTH = [1, 5, 10, 50, 100, 500, 1000];
// `form` says how far below the next letter a smaller one may stand in front of it: 499 is CDXCIX, LDVLIV, … or ID.
function roman(value: number, form: Value = 0): string | CellError {
  const loose = form === true ? 0 : form === false ? 4 : Math.trunc(Number(form));
  if (value < 0 || value > 3999 || !(loose >= 0 && loose <= 4)) return VALUE;
  let result = '', rest = value;
  for (let i = LETTERS.length - 1; i >= 0; i--) {
    while (rest >= WORTH[i]!) {
      result += LETTERS[i];
      rest -= WORTH[i]!;
    }
    if (i === 0) break;
    // What may be taken from this letter: the power of ten below it, or with looser forms ones further down.
    const nearest = i % 2 ? i - 1 : i - 2;
    for (let step = loose; step >= 0; step--) {
      const taken = nearest - step;
      if (taken < 0 || rest < WORTH[i]! - WORTH[taken]!) continue;
      if (taken !== nearest && taken % 2 === 1 && step % 2 === 0) continue;
      result += LETTERS[taken]! + LETTERS[i]!;
      rest -= WORTH[i]! - WORTH[taken]!;
      break;
    }
  }
  return result;
}
function arabic(source: string): number | CellError {
  const letters = source.replace(/^ +|(?<! ) +$/g, '').toUpperCase(), negative = letters.startsWith('-');
  let total = 0, highest = 0;
  for (const letter of (negative ? letters.slice(1) : letters).split('').reverse()) {
    const worth = WORTH[LETTERS.indexOf(letter)];
    if (worth === undefined) return VALUE;
    total += worth < highest ? -worth : worth;
    highest = Math.max(highest, worth);
  }
  return negative ? -total : total;
}

function base(value: number, radix: number, length?: number): string | CellError {
  if (value < 0 || value >= 2 ** 53 || radix < 2 || radix > 36 || (length !== undefined && (length < 0 || length >= 256))) return NUM;
  const digits = Math.trunc(value).toString(radix).toUpperCase();
  return digits === '0' && length !== undefined ? '0'.repeat(length) : digits.padStart(length ?? 0, '0');
}
function decimal(source: string, radix: number): number | CellError {
  if (radix < 2 || radix > 36) return NUM;
  if (source.length > 255) return VALUE;
  const digits = source.trimStart().toLowerCase().replace(radix === 16 ? /^0?x|h$/ : radix === 2 ? /b$/ : /^$/, '');
  let total = 0;
  for (const digit of digits) {
    const worth = parseInt(digit, 36);
    if (!(worth < radix)) return NUM;
    total = total * radix + worth;
  }
  return total;
}

// ---- several at once ----

function productSum(matrices: readonly Matrix[]): number | CellError {
  const [first] = matrices as [Matrix];
  if (matrices.some((one) => one.rows !== first.rows || one.columns !== first.columns)) return VALUE;
  for (const one of matrices) for (const value of one.values) if (isError(value)) return value;
  const height = Math.max(...matrices.map((one) => one.height)), width = Math.max(...matrices.map((one) => one.width));
  const at = (row: number, column: number): number => {
    let result = 1;
    for (const one of matrices) {
      const value = one.at(row, column);
      if (typeof value !== 'number') return 0;
      result *= value;
    }
    return result;
  };
  let total = 0;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) total += at(row, column);
  const beyond = first.size - height * width;
  return beyond ? total + beyond * at(first.rows - 1, first.columns - 1) : total;
}

const pairs = (add: (x: number, y: number) => number) => fn([severalCells, severalCells], (xs, ys) => {
  const both = pairsOf(xs, ys);
  return isError(both) ? both : both.x.length ? both.x.reduce((total, x, i) => total + add(x, both.y[i]!), 0) : DIV0;
});

// The functions that SUBTOTAL and AGGREGATE know by number.
const SUMMARIES: readonly ((list: readonly number[], values: number) => number | CellError)[] = [
  series.mean, (list) => list.length, (_, values) => values, series.largest, series.smallest, series.product,
  (list) => series.deviation(list), (list) => series.deviation(list, false), (list) => orNothing(series.sum(list), list.at(-1) ?? 0), (list) => series.variance(list), (list) => series.variance(list, false),
  series.median, series.mode,
];
const BY_RANK: readonly (((list: readonly number[], k: number) => number | CellError) | undefined)[] = [
  series.nthLargest, series.nthSmallest, series.percentile, series.quartile, (list, k) => series.percentile(list, k, true), (list, k) => series.quartile(list, k, true),
];

interface Visible { readonly list: number[]; readonly count: number; readonly failure?: CellError }
interface Leaving { readonly hidden: 'all' | 'filtered' | 'none'; readonly nested: boolean; readonly errors: boolean }

// The numbers in ranges, and how many values there are, leaving out other subtotals and what cannot be seen.
function visible(args: readonly Result[], at: At, leave: Leaving): Visible {
  const list: number[] = [];
  let count = 0;
  let failure: CellError | undefined;
  const add = (value: Value): void => {
    if (isError(value)) {
      if (leave.errors) return;
      failure ??= value;                   // unless they are only counted
    } else if (typeof value === 'number') list.push(value);
    if (value !== null) count++;
  };
  for (const arg of args) {
    if (arg instanceof Reference) {
      for (const area of arg.areas) {
        at.book.each(area, (value, row, column) => {
          if (leave.hidden !== 'none' && at.book.hidden(area.sheet, row, leave.hidden === 'filtered')) return;
          if (leave.nested && /\b(?:SUBTOTAL|AGGREGATE)\(/i.test(at.book.formulaAt(area.sheet, row, column) ?? '')) return;
          add(value);
        });
      }
    } else if (arg instanceof Matrix) arg.trimmed().values.forEach(add);
    else add(arg as Value);
  }
  return { list, count, ...(failure && { failure }) };
}

const summarize = (code: number, { list, count, failure }: Visible): number | CellError =>
  (failure && code !== 2 && code !== 3 ? failure : SUMMARIES[code - 1]!(list, count));

export const functions: Functions = {
  ABS: real(Math.abs),
  SIGN: real(Math.sign),
  SQRT: real(Math.sqrt),
  EXP: real(Math.exp),
  LN: real((x) => (x > 0 ? Math.log(x) : NUM)),
  LOG10: real((x) => (x > 0 ? Math.log10(x) : NUM)),
  LOG: fn([number, optional(number)], (x, root) => {
    if (x <= 0) return NUM;
    // Omitting the base uses LOG10. An explicit base divides two logarithms, even for 10.
    if (root === undefined) return Math.log10(x);
    return root <= 0 ? NUM : root === 1 ? DIV0 : Math.log(x) / Math.log(root);
  }),
  POWER: fn([number, number], power),
  PI: fn([], () => Math.PI),
  DEGREES: real((x) => (x / Math.PI) * 180),
  RADIANS: real((x) => (x / 180) * Math.PI),

  SIN: angle(Math.sin),
  COS: angle(Math.cos),
  TAN: angle(Math.tan),
  COT: angle((x) => over(Math.tan(x))),
  SEC: angle((x) => over(Math.cos(x))),
  CSC: angle((x) => over(Math.sin(x))),
  ASIN: real(Math.asin),
  ACOS: real(Math.acos),
  ATAN: real(Math.atan),
  ACOT: real((x) => Math.atan2(1, x)),
  ATAN2: fn([number, number], (x, y) => (x === 0 && y === 0 ? DIV0 : Math.atan2(y, x))),
  SINH: real((x) => (hasPower(x) ? Math.sinh(x) : NaN)),
  COSH: real((x) => (hasPower(x) ? Math.cosh(x) : NaN)),
  TANH: real(Math.tanh),
  COTH: real((x) => over(Math.tanh(x))),
  SECH: real((x) => 1 / Math.cosh(x)),
  CSCH: real((x) => over(Math.sinh(x))),
  ASINH: real((x) => (Number.isFinite(x * x) ? Math.asinh(x) : NUM)), // the square is what Excel cannot take
  ACOSH: real((x) => (Number.isFinite(x * x) ? Math.acosh(x) : NUM)),
  ATANH: real(Math.atanh),
  ACOTH: real((x) => (Math.abs(x) > 1 ? Math.atanh(1 / x) : NUM)),

  ROUND: fn([number, optional(integer)], (x, digits = 0) => roundTo(x, digits)),
  ROUNDDOWN: fn([number, optional(integer)], (x, digits = 0) => down(x, digits)),
  ROUNDUP: fn([number, optional(integer)], (x, digits = 0) => (digits < -308 && x !== 0 ? NUM : up(x, digits))),
  ROUNDSIG: fn([number, integer], (x, digits) => (digits < 1 ? NUM : x === 0 ? 0 : roundTo(x, digits - 1 - Math.floor(Math.log10(Math.abs(x)))))),
  TRUNC: fn([number, optional(integer)], (x, digits = 0) => down(x, digits)),
  // Excel floors at 15 significant digits, but keeps even a 16-digit integer intact.
  INT: real((x) => (Number.isInteger(x) ? x : Math.floor(round15(x)))),
  MOD: fn([number, number], (x, y) => {
    if (y === 0) return DIV0;
    if (Math.abs(x / y) >= 1_125_900_000_000) return NUM;
    const rest = x % y;
    if (rest === 0 || rest < 0 === y < 0) return rest;
    return rest + y === y ? 0 : rest + y;
  }),
  EVEN: real(awayToEven),
  ODD: real(awayToOdd),
  CEILING: fn([number, number], ceiling),
  'CEILING.XCL': fn([number, number], ceiling),
  FLOOR: fn([number, number], floor),
  'FLOOR.XCL': fn([number, number], floor),
  'CEILING.MATH': fn([number, omittable(number), optional(number)], ceilingMath),
  'CEILING.PRECISE': fn([number, omittable(number)], (x, unit) => ceilingMath(x, unit)),
  'ISO.CEILING': fn([number, omittable(number)], (x, unit) => ceilingMath(x, unit)),
  'FLOOR.MATH': fn([number, omittable(number), optional(number)], floorMath),
  'FLOOR.PRECISE': fn([number, omittable(number)], (x, unit) => floorMath(x, unit)),

  FACT: fn([number], (x) => (x < 0 ? NUM : factorial(Math.trunc(x)))), // -0.04 is too small, before it is cut to 0
  COMBIN: fn([floored, floored], combinations),
  COMBINA: fn([integer, number], (n, count) => {
    const k = Math.trunc(count);
    return n === 0 && k === 0 ? 1 : count < 0 ? NUM : combinations(n + k - 1, k);
  }),
  ROMAN: fn([integer, optional(scalar)], roman),
  ARABIC: fn([text], arabic),
  BASE: fn([number, integer, omittable(number)], base),
  DECIMAL: fn([text, integer], decimal),
  COLOR: fn([integer, integer, integer, optional(integer)], (red, green, blue, alpha = 0) =>
    ([red, green, blue, alpha].some((part) => part < 0 || part > 255) ? VALUE : alpha * 2 ** 24 + red * 65_536 + green * 256 + blue)),
  SUM: variadic([], totals, (...all) => orNothing(all.reduce((total, { sum }) => total + sum, 0), all.findLast(({ count }) => count)?.last ?? 0)),
  PRODUCT: variadic([], { ...numbers, convert: (result, at) => (result === undefined ? [] : numbers.convert(result, at)) }, (...lists) => series.product(lists.flat())),
  SUMSQ: variadic([], numbers, (...lists) => lists.flat().reduce((total, value) => total + value * value, 0)),
  SUMPRODUCT: variadic([], severalCells, (...matrices) => productSum(matrices)),
  SUMX2MY2: pairs((x, y) => x * x - y * y),
  SUMX2PY2: pairs((x, y) => x * x + y * y),
  SUMXMY2: pairs((x, y) => (x - y) ** 2),
  PERCENTOF: fn([numbers, numbers], (part, whole) => (series.sum(whole) === 0 ? DIV0 : series.sum(part) / series.sum(whole))),
  RAWSUBTRACT: variadic([number], number, (first, ...others) => others.reduce((a, b) => a - b, first)),

  SUBTOTAL: variadicAt([integer], reference, (at, code, ...references) => {
    if (code < 1 || code % 100 < 1 || code % 100 > 11 || code > 111) return VALUE;
    const found = visible(references, at, { hidden: code > 100 ? 'all' : 'filtered', nested: true, errors: false });
    return summarize(code % 100, found);
  }, { position: true }),
  AGGREGATE: variadicAt([integer, integer, rawArray], optional(raw), (at, code, option, ...args) => {
    if (code < 1 || code > 19 || option < 0 || option > 7) return VALUE;
    const leave: Leaving = { hidden: option % 2 === 1 ? 'all' : 'none', nested: option < 4, errors: [2, 3, 6, 7].includes(option) };
    const byRank = BY_RANK[code - 14];
    const found = visible(byRank ? args.slice(0, 1) : args, at, leave);
    if (!byRank) return args.find(isError) ?? (args.every((arg) => arg instanceof Reference) ? summarize(code, found) : VALUE);
    if (args.length < 2 || args[0] === undefined) return VALUE;
    if (isError(args[0])) return args[0];
    const [, which] = args, ranks = which instanceof Reference && !at.array ? new Matrix(1, 1, [crossing(which, at)]) : toMatrix(which, at);
    if (isError(ranks)) return ranks;
    const answers = ranks.map((rank) => {
      const k = toNumber(rank, at.book.date1904);
      return typeof k === 'number' ? found.failure ?? byRank(found.list, k) : VALUE;
    });
    return answers.size === 1 ? answers.at(0, 0) : answers;
  }, { position: true }),

  MMULT: fn([matrix, matrix], (left, right) => {
    const a = numbersOf(left), b = numbersOf(right);
    if (isError(a)) return a;
    if (isError(b)) return b;
    return left.columns === right.rows ? matrixOf(multiply(a, b)) : VALUE;
  }),
  MDETERM: fn([matrix], (values) => {
    const grid = numbersOf(values);
    return isError(grid) ? grid : values.rows === values.columns ? eliminate(grid, []) : VALUE;
  }),
  MINVERSE: fn([matrix], (values) => {
    const grid = numbersOf(values);
    const result = isError(grid) ? grid : inverse(grid);
    return isError(result) ? result : matrixOf(result);
  }),
  MUNIT: fn([integer], (size) => (size < 1 ? VALUE : Matrix.build(size, size, (row, column) => (row === column ? 1 : 0)))),

  SEQUENCE: fn([omittable(integer), omittable(integer), omittable(number), omittable(number)], (rows = 1, columns = 1, start = 1, step = 1) => {
    if (rows < 0 || columns < 0) return VALUE;
    if (!rows || !columns) return CALC;
    return Matrix.build(rows, columns, (row, column) => start + (row * columns + column) * step);
  }),
  RAND: fn([], () => Math.random(), { volatile: true }),
  'RAND.NV': fn([], () => Math.random()),
  'RANDBETWEEN.NV': fn([number, number], randomBetween),
  RANDARRAY: fn([omittable(integer), omittable(integer), omittable(number), omittable(number), omittable(logical)], (rows = 1, columns = 1, low = 0, high = 1, whole = false) => {
    if (rows < 1 || columns < 1 || low > high) return VALUE;
    return Matrix.build(rows, columns, () => (whole ? (randomBetween(low, high) as Value) : low + Math.random() * (high - low)));
  }, { volatile: true }),

  ...toolPak({
    SQRTPI: real((x) => Math.sqrt(x * Math.PI)),
    QUOTIENT: fn([number, number], (x, y) => (y === 0 ? DIV0 : Math.trunc(x / y))),
    MROUND: fn([number, number], (x, unit) => (x === 0 || unit === 0 ? 0 : x * unit < 0 ? NUM : steps(Math.floor(ratio(x, unit) + 0.5), unit))),
    FACTDOUBLE: fn([integer], (n) => {
      if (n < -1) return NUM;
      let result = 1;
      for (let i = n; i > 1 && Number.isFinite(result); i -= 2) result *= i;
      return result;
    }),
    MULTINOMIAL: variadic([wholes], optional(wholes), (...lists) => {
      let result = 1, total = 0;
      const values = wholeList(lists);
      if (!Array.isArray(values)) return values;
      if (series.sum(values) > 170) return NUM; // it goes by factorials
      for (const n of values) {
        const ways = combinations((total += n), n);
        if (typeof ways !== 'number') return ways;
        result *= ways;
      }
      return result;
    }),
    GCD: variadic([wholes], optional(wholes), (...lists) => {
      const list = wholeList(lists);
      return Array.isArray(list) ? list.reduce(gcd, 0) : list;
    }),
    LCM: variadic([wholes], optional(wholes), (...lists) => {
      const list = wholeList(lists);
      if (!Array.isArray(list)) return list;
      const least = list.includes(0) ? 0 : list.reduce((a, b) => (a / gcd(a, b)) * b, 1);
      return least > 2 ** 53 ? NUM : least;
    }),
    SERIESSUM: fn([number, number, number, { ...factors, takes: 'range' }], (x, start, step, factors) => {
      // An empty range contributes no powers. A zero base requires every exponent to be positive.
      if (x === 0 && factors.length && (start <= 0 || start + (factors.length - 1) * step <= 0)) return NUM;
      return factors.reduce((total, factor, i) => {
        const exponent = start + i * step;
        // Excel leaves out just the terms for which a negative base has no real power.
        return x < 0 && !Number.isInteger(exponent) ? total : total + factor * x ** exponent;
      }, 0);
    }),
    RANDBETWEEN: fn([number, number], randomBetween, { volatile: true }),
  }),
};

function randomBetween(low: number, high: number): number | CellError {
  const from = Math.ceil(low), to = Math.floor(high);
  return low > high ? NUM : to < from ? from : from + Math.floor(Math.random() * (to - from + 1));
}
