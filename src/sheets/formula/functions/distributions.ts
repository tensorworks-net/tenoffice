// Probability distributions, their inverses, and the tests that use them.
import type { CellError } from '../../model.ts';
import { solveFor, solveFromZero } from '../numeric/quantile.ts';
import {
  betaShares, binomialDensity, gamma, gammaShares, logGamma, normalDensity, normalQuantile, normalShare, poissonDensity,
} from '../numeric/special.ts';
import { type At, type Functions, fn, fnAt, floored as integer, list, logical, matrix, number, numbers, omittable, optional, type Param, severalCells } from '../signature.ts';
import { DIV0, isError, type Matrix, NA, NUM, VALUE } from '../values.ts';
import * as series from './series.ts';
import { pairsOf } from './statistics.ts';

type Answer = number | CellError;
const isShare = (p: number): boolean => p >= 0 && p <= 1;

// ---- continuous ----

const normal = (x: number, middle: number, spread: number, cumulative: boolean): Answer => {
  if (spread <= 0) return NUM;
  const z = (x - middle) / spread;
  return cumulative ? normalShare(z) : normalDensity(z) / spread;
};
const normalInverse = (p: number, middle = 0, spread = 1): Answer => (p <= 0 || p >= 1 || spread <= 0 ? NUM : middle + spread * normalQuantile(p));

const logNormal = (x: number, middle: number, spread: number, cumulative: boolean): Answer => {
  if (x <= 0 || spread <= 0) return NUM;
  const z = (Math.log(x) - middle) / spread;
  return cumulative ? normalShare(z) : normalDensity(z) / (spread * x);
};
const logNormalInverse = (p: number, middle = 0, spread = 1): Answer => (p <= 0 || p >= 1 || spread <= 0 ? NUM : Math.exp(middle + spread * normalQuantile(p)));

const exponential = (x: number, rate: number, cumulative: boolean): Answer => (x < 0 || rate <= 0 ? NUM : cumulative ? -Math.expm1(-rate * x) : rate * Math.exp(-rate * x));
const weibull = (x: number, shape: number, scale: number, cumulative: boolean): Answer => {
  if (x < 0 || shape <= 0 || scale <= 0) return NUM;
  const power = Math.exp(shape * Math.log(x / scale));
  if (!Number.isFinite(power)) return NUM;
  if (cumulative) return -Math.expm1(-power);
  // Excel raises the scale on its own for the density, even when the ratio would fit.
  const divisor = Math.exp(shape * Math.log(scale));
  if (!Number.isFinite(divisor)) return NUM;
  if (divisor < 2 ** -1022) return DIV0;
  if (x === 0) return 0;                  // whatever the shape
  return (shape / divisor) * Math.exp((shape - 1) * Math.log(x)) * Math.exp(-power);
};

// Of the gamma distribution with scale 1.
const gammaDensity = (x: number, shape: number): number => {
  if (x === 0) return shape < 1 ? Infinity : shape === 1 ? 1 : 0;
  return shape < 1 ? (poissonDensity(shape, x) * shape) / x : poissonDensity(shape - 1, x);
};
const gammaDistribution = (x: number, shape: number, scale: number, cumulative: boolean): Answer => {
  if (x < 0 || shape <= 0 || scale <= 0) return NUM;
  return cumulative ? gammaShares(shape, x / scale).lower : gammaDensity(x / scale, shape) / scale;
};
// The density at 0 would be a number for an exponential distribution, but Excel gives none.
const gammaFunction = (x: number, shape: number, scale: number, cumulative: boolean): Answer =>
  (x === 0 && shape === 1 && !cumulative ? NUM : gammaDistribution(x, shape, scale, cumulative));
const gammaInverse = (p: number, shape: number, scale: number, fromEnd = false): Answer => {
  if (!isShare(p) || shape <= 0 || scale <= 0 || p === (fromEnd ? 0 : 1)) return NUM;
  return scale * solveFromZero(p, fromEnd, (x) => gammaShares(shape, x), (x) => gammaDensity(x, shape), shape);
};

const chiSquare = (x: number, freedom: number, cumulative: boolean): Answer => (freedom < 1 || freedom > 1e10 ? NUM : gammaDistribution(x, freedom / 2, 2, cumulative));
const chiSquareAbove = (x: number, freedom: number): Answer => (freedom < 1 || freedom > 1e10 || x < 0 ? NUM : gammaShares(freedom / 2, x / 2).upper);
const chiSquareInverse = (p: number, freedom: number, fromEnd: boolean): Answer => (freedom < 1 || freedom > 1e10 ? NUM : gammaInverse(p, freedom / 2, 2, fromEnd));

function betaDensity(x: number, a: number, b: number): number {
  if (x === 0) return a < 1 ? Infinity : a === 1 ? b : 0;
  if (x === 1) return b < 1 ? Infinity : b === 1 ? a : 0;
  // Use the density's actual exponents where they are nonnegative. Including
  // an extra factor x or 1-x in the mass can underflow before division.
  // Pass the smaller exponent directly to avoid losing it in the sum.
  const u = a < 1 ? a : a - 1, v = b < 1 ? b : b - 1, y = 1 - x;
  const mass = u <= v ? binomialDensity(u, u + v, x, y) : binomialDensity(v, u + v, y, x);
  if (a >= 1) return b >= 1 ? mass * (a + b - 1) : mass * (b / y);
  if (b >= 1) return mass * (a / x);
  return (mass * a * b) / ((a + b) * x * y);
}
function betaDistribution({ book }: At, x: number, a: number, b: number, cumulative = true, low = 0, high = 1, standard = false): Answer {
  const calc = book.workbook.dialect === 'opendocument';
  // Calc's COM.MICROSOFT.BETA.DIST checks the interval before scaling.
  // OpenFormula BETADIST instead extends the probability outside it.
  if (calc && !standard) {
    if (a <= 0 || b <= 0 || x < low || x > high) return VALUE;
    if (low === high) return NUM;
  }
  if (a <= 0 || b <= 0 || low >= high) return calc ? VALUE : NUM;
  if (x < low || x > high) return calc ? Number(cumulative && x > high) : NUM;
  const place = (x - low) / (high - low);
  if (cumulative) return betaShares(a, b, place).lower;
  if (calc) {
    if ((x === low && a < 1) || (x === high && b < 1)) return VALUE;
  } else {
    // Excel checks for 0 raised to a nonpositive power before rescaling x.
    if ((x === 0 && a <= 1) || (x === 1 && b <= 1)) return NUM;
    if (x === low || x === high) return 0;
  }
  return betaDensity(place, a, b) / (high - low);
}
// A shape below 1 can put the quantile hundreds of decimal places from the end.
// Bisect in log space there, and reject a tail smaller than Excel can represent.
function betaTail(p: number, a: number, b: number): number | undefined {
  if (a >= 1 || !(betaShares(a, b, Number.EPSILON).lower >= p)) return undefined;
  const least = 2 ** -1022;
  if (betaShares(a, b, least).lower > p) return NaN;
  return Math.exp(solveFor(p, (log) => betaShares(a, b, Math.exp(log)).lower, undefined, Math.log(least), Math.log(Number.EPSILON)));
}
function betaInverse(p: number, a: number, b: number, low = 0, high = 1): Answer {
  if (a <= 0 || b <= 0 || p <= 0 || p >= 1 || low >= high) return NUM;
  const lower = betaTail(p, a, b);
  if (lower !== undefined) return low + (high - low) * lower;
  const upper = betaTail(1 - p, b, a);
  if (upper !== undefined) return high - (high - low) * upper;
  return low + (high - low) * solveFor(p, (x) => betaShares(a, b, x).lower, (x) => betaDensity(x, a, b), 0, 1, a / (a + b));
}

// Student's t: the share above |t|.
const studentTail = (t: number, freedom: number): number => {
  const square = t * t;
  return betaShares(freedom / 2, 0.5, freedom / (freedom + square), square / (freedom + square)).lower / 2;
};
const student = (t: number, freedom: number): number => (t > 0 ? 1 - studentTail(t, freedom) : studentTail(t, freedom));
const studentDensity = (t: number, freedom: number): number => {
  const most = freedom > 1e6 ? (1 - 1 / (4 * freedom)) / Math.sqrt(2 * Math.PI) : Math.exp(logGamma((freedom + 1) / 2) - logGamma(freedom / 2)) / Math.sqrt(freedom * Math.PI);
  return most * Math.exp(-((freedom + 1) / 2) * Math.log1p((t * t) / freedom));
};
// Where a tail of this share begins.
const studentPoint = (tail: number, freedom: number): number =>
  (tail >= 0.5 ? 0 : freedom === 1 ? 1 / Math.tan(Math.PI * tail) : solveFromZero(tail, true, (t) => ({ lower: 0, upper: studentTail(t, freedom) }), (t) => studentDensity(t, freedom), 1));
const studentInverse = (p: number, freedom: number): number => (p < 0.5 ? -studentPoint(p, freedom) : studentPoint(1 - p, freedom));

const fShares = (x: number, d1: number, d2: number): { readonly lower: number; readonly upper: number } => {
  const total = d1 * x + d2;
  return betaShares(d1 / 2, d2 / 2, (d1 * x) / total, d2 / total);
};
const fDensity = (x: number, d1: number, d2: number): number => {
  if (x === 0) return d1 < 2 ? Infinity : d1 === 2 ? 1 : 0;
  const total = d1 * x + d2;
  return (betaDensity((d1 * x) / total, d1 / 2, d2 / 2) * d1 * d2) / (total * total);
};
const areFreedoms = (...freedoms: readonly number[]): boolean => freedoms.every((d) => d >= 1 && d <= 1e10);
const fDistribution = (x: number, d1: number, d2: number, cumulative: boolean): Answer => (x < 0 || !areFreedoms(d1, d2) ? NUM : cumulative ? fShares(x, d1, d2).lower : fDensity(x, d1, d2));
const fAbove = (x: number, d1: number, d2: number): Answer => (x < 0 || !areFreedoms(d1, d2) ? NUM : fShares(x, d1, d2).upper);
const fInverse = (p: number, d1: number, d2: number, fromEnd: boolean): Answer =>
  (!isShare(p) || p === (fromEnd ? 0 : 1) || !areFreedoms(d1, d2) ? NUM : solveFromZero(p, fromEnd, (x) => fShares(x, d1, d2), (x) => fDensity(x, d1, d2), 1));

// ---- of whole numbers ----

const noSuccess = (n: number, p: number): number => Math.exp(n * Math.log1p(-p));
const binomial = (k: number, n: number, p: number, cumulative: boolean): Answer => {
  if (k < 0 || k > n || n > series.MOST_TRIALS || !isShare(p)) return NUM;
  if (p === 1 && k === 0 && n > 0 && !cumulative) return NUM; // it takes a logarithm of nothing
  if (k === 0 && n > 0) return noSuccess(n, p);
  return !cumulative ? binomialDensity(k, n, p) : k === n ? 1 : betaShares(k + 1, n - k, p).upper;
};
const binomialRange = (n: number, p: number, from: number, to = from): Answer => {
  if (n < 0 || n > series.MOST_TRIALS || !isShare(p) || from < 0 || from > n || to < from || to > n) return NUM;
  if (to - from > 1000) {
    // Above the mean, subtract the probabilities of at least k successes. Both cumulative values can round to one.
    if (from > n * p) return betaShares(from, n - from + 1, p).lower - (to === n ? 0 : betaShares(to + 1, n - to, p).lower);
    return (binomial(to, n, p, true) as number) - (from ? (binomial(from - 1, n, p, true) as number) : 0);
  }
  let sum = 0;
  for (let k = from; k <= to; k++) sum += binomialDensity(k, n, p);
  return sum;
};
function binomialInverse(n: number, p: number, share: number): Answer {
  if (n < 0 || n > series.MOST_TRIALS || p <= 0 || p >= 1 || share <= 0 || share >= 1) return NUM;
  // Only at zero successes is the upper bound strict. Even equality gives one success.
  if (share < noSuccess(n, p)) return 0;
  // Allow for rounding relative to the smaller tail. A fixed allowance near one can skip dozens of successes.
  const target = share - Math.min(share, 1 - share) * 1e-14;
  let low = 1, high = n;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    // With equal chances and an odd number of trials, exactly half the outcomes fall on each side.
    const enough = p === 0.5 && 2 * middle + 1 === n ? share <= 0.5 : (binomial(middle, n, p, true) as number) >= target;
    if (enough) high = middle;
    else low = middle + 1;
  }
  return low;
}
const poisson = (k: number, average: number, cumulative: boolean): Answer => (k < 0 || average < 0 ? NUM : cumulative ? gammaShares(k + 1, average).upper : poissonDensity(k, average));
const negativeBinomial = (failures: number, successes: number, p: number, cumulative: boolean): Answer => {
  if (failures < 0 || successes < 1 || p <= 0 || p >= 1) return NUM;
  return cumulative ? betaShares(successes, failures + 1, p).lower : (successes / (successes + failures)) * binomialDensity(successes, successes + failures, p);
};
function hypergeometric(k: number, drawn: number, marked: number, total: number, cumulative: boolean): Answer {
  if (k < 0 || drawn < 0 || marked < 0 || total <= 0 || total > series.MOST_TRIALS || drawn > total || marked > total) return NUM;
  if (k > Math.min(drawn, marked)) return cumulative ? 1 : 0;
  const least = Math.max(0, drawn + marked - total);
  if (k < least) return 0;
  // Three binomial chances with the same p in place of factorials.
  const p = drawn / total;
  const density = (i: number): number => (p === 1 ? (i === marked ? 1 : 0) : (binomialDensity(i, marked, p) * binomialDensity(drawn - i, total - marked, p)) / binomialDensity(drawn, total, p));
  if (!cumulative) return density(k);
  // From where they are largest both ways, until they no longer matter.
  const peak = Math.min(k, Math.max(least, Math.floor(((drawn + 1) * (marked + 1)) / (total + 2))));
  let sum = 0;
  for (const step of [-1, 1]) {
    for (let i = step < 0 ? peak : peak + 1; i >= least && i <= k; i += step) {
      const part = density(i);
      sum += part;
      if (part <= sum * 1e-17) break;
    }
  }
  return Math.min(1, sum);
}

// ---- tests ----

function tTest(first: Matrix, second: Matrix, tails: number, kind: number): Answer {
  if ((tails !== 1 && tails !== 2) || kind < 1 || kind > 3) return NUM;
  let t: number, freedom: number;
  if (kind === 1) {
    if (first.size !== second.size) return NA;
    const pairs = pairsOf(first, second);
    if (isError(pairs)) return pairs;
    const differences = pairs.x.map((x, i) => x - pairs.y[i]!);
    const spread = series.deviation(differences);
    if (typeof spread !== 'number' || spread === 0) return DIV0;
    t = (series.sum(differences) / differences.length / spread) * Math.sqrt(differences.length);
    freedom = differences.length - 1;
  } else {
    const failure = [first, second].map(({ values }) => values.find(isError)).find((error) => error !== undefined);
    if (failure) return failure;
    const [a, b] = [first, second].map((values) => values.values.filter((value) => typeof value === 'number')) as [number[], number[]];
    const va = series.variance(a), vb = series.variance(b);
    if (typeof va !== 'number' || typeof vb !== 'number') return DIV0;
    const distance = series.sum(a) / a.length - series.sum(b) / b.length;
    if (kind === 2) {
      freedom = a.length + b.length - 2;
      t = distance / Math.sqrt((((a.length - 1) * va + (b.length - 1) * vb) / freedom) * (1 / a.length + 1 / b.length));
    } else {
      const sa = va / a.length, sb = vb / b.length;
      t = distance / Math.sqrt(sa + sb);
      freedom = (sa + sb) ** 2 / (sa ** 2 / (a.length - 1) + sb ** 2 / (b.length - 1));
    }
    if (!Number.isFinite(t)) return DIV0;
  }
  return tails * studentTail(t, freedom);
}
const severalNumbers: Param<number[]> = { ...list, convert: (result, at) => {
  const cells = severalCells.convert(result, at);
  return isError(cells) ? cells : list.convert(result, at);
} };
function fTest(a: readonly number[], b: readonly number[]): Answer {
  const va = series.variance(a), vb = series.variance(b);
  if (typeof va !== 'number' || typeof vb !== 'number' || va === 0 || vb === 0) return DIV0;
  const { lower, upper } = fShares(va / vb, a.length - 1, b.length - 1);
  return 2 * Math.min(lower, upper);
}
function chiSquareTest(actual: Matrix, expected: Matrix): Answer {
  if (actual.size !== expected.size || actual.size < 2) return NA;
  const pairs = pairsOf(actual, expected);
  if (isError(pairs)) return pairs;
  if (pairs.y.includes(0) || ![actual, expected].every(({ values }) => values.some((value) => typeof value === 'number'))) return DIV0;
  const sum = pairs.x.reduce((total, x, i) => total + (x - pairs.y[i]!) ** 2 / pairs.y[i]!, 0);
  const freedom = actual.rows === 1 || actual.columns === 1 ? actual.size - 1 : (actual.rows - 1) * (actual.columns - 1);
  return chiSquareAbove(sum, freedom);
}
function zTest(list: readonly number[], x: number, known?: number): Answer {
  const spread = known ?? series.deviation(list);
  if (!list.length) return NA;
  if (typeof spread !== 'number') return spread;
  if (list.length === 1) return DIV0;
  if (spread <= 0) return known === undefined ? DIV0 : NUM;
  return normalShare(-((series.sum(list) / list.length - x) / (spread / Math.sqrt(list.length))));
}
const confidence = (alpha: number, spread: number, size: number): Answer => (alpha <= 0 || alpha >= 1 || spread <= 0 || size < 1 ? NUM : (-normalQuantile(alpha / 2) * spread) / Math.sqrt(size));

// ---- by name ----

const four = [number, number, number, logical] as const;
const chiAbove = fn([number, integer], chiSquareAbove);
const chiInverseAbove = fn([number, integer], (p, freedom) => chiSquareInverse(p, freedom, true));
const fAboveFunction = fn([number, integer, integer], fAbove);
const fInverseAbove = fn([number, integer, integer], (p, d1, d2) => fInverse(p, d1, d2, true));
const oldNormal = fn([number], normalShare);
const oldNormalInverse = fn([number], (p) => normalInverse(p));
const studentByTails = fn([number, integer, integer], (t, freedom, tails) => (t < 0 || !areFreedoms(freedom) || (tails !== 1 && tails !== 2) ? NUM : tails * studentTail(t, freedom)));
// With one degree of freedom, Excel divides by the tangent of nothing.
const noStudent = (p: number, freedom: number): CellError => (p === 0 && freedom === 1 ? DIV0 : NUM);
// Above 1 the documentation has #NUM!, Excel itself goes on below 0.
const studentTwoTails = fn([number, integer], (p, freedom) => (p <= 0 || p >= 2 || !areFreedoms(freedom) ? noStudent(p, freedom) : p <= 1 ? studentPoint(p / 2, freedom) : -studentPoint(1 - p / 2, freedom)));
const gammaLogarithm = fn([number], (x) => (x <= 0 ? NUM : logGamma(x)));

export const functions: Functions = {
  'NORM.DIST': fn(four, normal),
  NORMDIST: fn([number, number, number, optional(logical)], (x, middle, spread, cumulative = true) => normal(x, middle, spread, cumulative)),
  'NORM.INV': fn([number, number, number], normalInverse),
  NORMINV: fn([number, number, number], normalInverse),
  'NORM.S.DIST': fn([number, logical], (z, cumulative) => (cumulative ? normalShare(z) : normalDensity(z))),
  NORMSDIST: oldNormal,
  'LEGACY.NORMSDIST': oldNormal,
  'NORM.S.INV': oldNormalInverse,
  NORMSINV: oldNormalInverse,
  'LEGACY.NORMSINV': oldNormalInverse,
  PHI: fn([number], normalDensity),
  GAUSS: fn([number], (z) => (Math.abs(z) < 1 ? Math.sign(z) * gammaShares(0.5, (z * z) / 2).lower / 2 : normalShare(z) - 0.5)),
  CONFIDENCE: fn([number, number, integer], confidence),
  'CONFIDENCE.NORM': fn([number, number, integer], confidence),
  'CONFIDENCE.T': fn([number, number, integer], (alpha, spread, size) =>
    (alpha <= 0 || alpha >= 1 || spread <= 0 || size < 1 || size - 1 > 1e10 ? NUM : size === 1 ? DIV0 : (studentPoint(alpha / 2, size - 1) * spread) / Math.sqrt(size))),
  'LOGNORM.DIST': fn(four, logNormal),
  LOGNORMDIST: fn([number, optional(number), optional(number), optional(logical)], (x, middle = 0, spread = 1, cumulative = true) => logNormal(x, middle, spread, cumulative)),
  'LOGNORM.INV': fn([number, number, number], logNormalInverse),
  LOGINV: fn([number, optional(number), optional(number)], logNormalInverse),

  'EXPON.DIST': fn([number, number, logical], exponential),
  EXPONDIST: fn([number, number, logical], exponential),
  'WEIBULL.DIST': fn(four, weibull),
  WEIBULL: fn(four, weibull),
  GAMMA: fn([number], (x) => (x === 0 || (x < 0 && Number.isInteger(x)) ? NUM : gamma(x))),
  GAMMALN: gammaLogarithm,
  'GAMMALN.PRECISE': gammaLogarithm,
  'GAMMA.DIST': fn(four, gammaFunction),
  GAMMADIST: fn([number, number, number, optional(logical)], (x, shape, scale, cumulative = true) => gammaFunction(x, shape, scale, cumulative)),
  'GAMMA.INV': fn([number, number, number], (p, shape, scale) => gammaInverse(p, shape, scale)),
  GAMMAINV: fn([number, number, number], (p, shape, scale) => gammaInverse(p, shape, scale)),
  'BETA.DIST': fnAt([number, number, number, logical, optional(number), optional(number)], betaDistribution),
  BETADIST: fnAt([number, number, number, optional(number), optional(number), optional(logical)],
    (at, x, a, b, low, high, cumulative) => betaDistribution(at, x, a, b, cumulative, low, high, true)),
  'BETA.INV': fn([number, number, number, optional(number), optional(number)], betaInverse),
  BETAINV: fn([number, number, number, optional(number), optional(number)], betaInverse),

  'CHISQ.DIST': fn([number, integer, logical], chiSquare),
  CHISQDIST: fn([number, integer, optional(logical)], (x, freedom, cumulative = true) => (x < 0 ? 0 : chiSquare(x, freedom, cumulative))),
  'CHISQ.DIST.RT': chiAbove,
  CHIDIST: chiAbove,
  'LEGACY.CHIDIST': chiAbove,
  'CHISQ.INV': fn([number, integer], (p, freedom) => chiSquareInverse(p, freedom, false)),
  CHISQINV: fn([number, integer], (p, freedom) => chiSquareInverse(p, freedom, false)),
  'CHISQ.INV.RT': chiInverseAbove,
  CHIINV: chiInverseAbove,
  'LEGACY.CHIINV': chiInverseAbove,

  'T.DIST': fn([number, integer, logical], (t, freedom, cumulative) => {
    if (cumulative) return areFreedoms(freedom) ? student(t, freedom) : NUM;
    return freedom < 1 ? (freedom < 0 ? NUM : DIV0) : studentDensity(t, freedom);
  }),
  'T.DIST.RT': fn([number, integer], (t, freedom) => (areFreedoms(freedom) ? student(-t, freedom) : NUM)),
  'T.DIST.2T': fn([number, integer], (t, freedom) => (!areFreedoms(freedom) || t < 0 ? NUM : 2 * studentTail(t, freedom))),
  TDIST: studentByTails,
  'LEGACY.TDIST': studentByTails,
  'T.INV': fn([number, integer], (p, freedom) => (p <= 0 || p >= 1 || !areFreedoms(freedom) ? noStudent(p, freedom) : studentInverse(p, freedom))),
  'T.INV.2T': studentTwoTails,
  TINV: studentTwoTails,

  'F.DIST': fn([number, integer, integer, logical], fDistribution),
  'F.DIST.RT': fAboveFunction,
  FDIST: fAboveFunction,
  'LEGACY.FDIST': fAboveFunction,
  'F.INV': fn([number, integer, integer], (p, d1, d2) => fInverse(p, d1, d2, false)),
  'F.INV.RT': fInverseAbove,
  FINV: fInverseAbove,
  'LEGACY.FINV': fInverseAbove,

  'BINOM.DIST': fn([integer, integer, number, logical], binomial),
  BINOMDIST: fn([integer, integer, number, logical], binomial),
  'BINOM.DIST.RANGE': fn([integer, number, integer, omittable(integer)], binomialRange),
  B: fn([integer, number, integer, optional(integer)], binomialRange),
  'BINOM.INV': fn([integer, number, number], binomialInverse),
  CRITBINOM: fn([integer, number, number], binomialInverse),
  'POISSON.DIST': fn([integer, number, logical], poisson),
  POISSON: fn([integer, number, optional(logical)], (k, average, cumulative = true) => poisson(k, average, cumulative)),
  'NEGBINOM.DIST': fn([integer, integer, number, logical], negativeBinomial),
  NEGBINOMDIST: fn([integer, integer, number], (failures, successes, p) => negativeBinomial(failures, successes, p, false)),
  'HYPGEOM.DIST': fn([integer, integer, integer, integer, logical], hypergeometric),
  HYPGEOMDIST: fn([integer, integer, integer, integer, optional(logical)], (k, drawn, marked, total, cumulative = false) => hypergeometric(k, drawn, marked, total, cumulative)),

  'T.TEST': fn([severalCells, severalCells, integer, integer], tTest),
  TTEST: fn([severalCells, severalCells, integer, integer], tTest),
  'F.TEST': fn([severalNumbers, severalNumbers], fTest),
  FTEST: fn([severalNumbers, severalNumbers], fTest),
  'CHISQ.TEST': fn([severalCells, severalCells], chiSquareTest),
  CHITEST: fn([severalCells, severalCells], chiSquareTest),
  'Z.TEST': fn([numbers, number, optional(number)], zTest),
  ZTEST: fn([numbers, number, optional(number)], zTest),
};
