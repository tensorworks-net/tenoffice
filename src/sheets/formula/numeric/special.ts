// The gamma, beta and error functions, to nearly all digits a number has. Where a formula would subtract numbers that are
// almost the same, or take the exponential of a large one, another is used.

const LN_SQRT_2PI = 0.9189385332046727, SQRT_2PI = 2.5066282746310007;
const TINY = 1e-300, EPSILON = 2 ** -53;

// ---- gamma ----

// B(2k) / (2k(2k-1)): how far Stirling's formula is off, by powers of 1/x².
const STIRLING = [1 / 12, -1 / 360, 1 / 1260, -1 / 1680, 1 / 1188, -691 / 360_360, 1 / 156, -3617 / 122_400];
const correction = (x: number): number => {
  const square = 1 / (x * x);
  let result = 0;
  for (let i = STIRLING.length - 1; i >= 0; i--) result = result * square + STIRLING[i]!;
  return result / x;
};

const FACTORIALS = [1];
for (let i = 1; i <= 170; i++) FACTORIALS.push(FACTORIALS[i - 1]! * i);

export function gamma(x: number): number {
  if (Number.isInteger(x)) return x > 171 ? Infinity : x > 0 ? FACTORIALS[x - 1]! : NaN;
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  if (x > 171.7) return Infinity;
  let product = 1, at = x;
  for (; at < 15; at++) product *= at;
  const half = at ** (at / 2 - 0.25);      // in two steps, for the whole power may be too large
  return ((SQRT_2PI * half * Math.exp(-at + correction(at))) * half) / product;
}

// The logarithm of the size of gamma.
export function logGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - logGamma(1 - x);
  if (x < 15) return Math.log(gamma(x));
  return (x - 0.5) * Math.log(x) - x + LN_SQRT_2PI + correction(x);
}

// ln(x!) without Stirling's formula in it.
function stirlingError(x: number): number {
  if (x >= 15) return correction(x);
  return x === 0 ? 0 : Math.log(gamma(x + 1) / (SQRT_2PI * Math.sqrt(x))) - x * (Math.log(x) - 1);
}
// x·ln(x/m) + m − x, also when x and m are nearly the same.
function deviance(x: number, m: number): number {
  if (Math.abs(x - m) >= 0.1 * (x + m)) return x * Math.log(x / m) + m - x;
  const v = (x - m) / (x + m);
  let sum = (x - m) * v, term = 2 * x * v;
  for (let j = 1; j < 1000; j++) {
    term *= v * v;
    const next = sum + term / (2 * j + 1);
    if (next === sum) break;
    sum = next;
  }
  return sum;
}

// m^x·e^-m / x!, the chance of x events where m are expected (Loader's way). x need not be whole.
export function poissonDensity(x: number, m: number): number {
  if (m === 0) return x === 0 ? 1 : 0;
  if (x === 0) return Math.exp(-m);
  if (x < 0) return 0;
  return Math.exp(-stirlingError(x) - deviance(x, m)) / Math.sqrt(2 * Math.PI * x);
}
// The chance of x out of n, where each has the chance p; q is 1 − p.
export function binomialDensity(x: number, n: number, p: number, q = 1 - p): number {
  if (x < 0 || x > n) return 0;
  if (p === 0) return x === 0 ? 1 : 0;
  if (q === 0) return x === n ? 1 : 0;
  if (x === 0) return Math.exp(p < 0.1 ? n * Math.log1p(-p) : n * Math.log(q));
  if (x === n) return p ** n;
  const exponent = stirlingError(n) - stirlingError(x) - stirlingError(n - x) - deviance(x, n * p) - deviance(n - x, n * q);
  return Math.exp(exponent) * Math.sqrt(n / (2 * Math.PI * x * (n - x)));
}

// A continued fraction a1/(b1 + a2/(b2 + …)), by Lentz's method. `next` gives [a, b] of each step.
function fraction(next: (i: number) => readonly [a: number, b: number]): number {
  let value = TINY, c = TINY, d = 0;
  for (let i = 1; i < 100_000; i++) {
    const [a, b] = next(i);
    d = b + a * d || TINY;
    c = b + a / c || TINY;
    d = 1 / d;
    const step = c * d;
    value *= step;
    if (Math.abs(step - 1) <= 2 * EPSILON) break;
  }
  return value;
}

// How much of the gamma function's integral lies below x, and above it.
export function gammaShares(a: number, x: number): { readonly lower: number; readonly upper: number } {
  if (x <= 0) return { lower: 0, upper: 1 };
  if (x === Infinity) return { lower: 1, upper: 0 };
  if (x < a + 1) {
    let term = 1, sum = 1;
    for (let n = 1; n < 100_000; n++) {
      term *= x / (a + n);
      sum += term;
      if (term < sum * EPSILON) break;
    }
    const lower = Math.min(1, poissonDensity(a, x) * sum);
    return { lower, upper: 1 - lower };
  }
  const density = poissonDensity(a, x) * a;
  const upper = Math.min(1, density * fraction((i) => (i === 1 ? [1, x + 1 - a] : [(1 - i) * (i - 1 - a), x + 2 * i - 1 - a])));
  return { lower: 1 - upper, upper };
}

// ---- beta ----

export const beta = (a: number, b: number): number => (a + b < 170 ? (gamma(a) * gamma(b)) / gamma(a + b) : Math.exp(logGamma(a) + logGamma(b) - logGamma(a + b)));

// How much of the beta function's integral lies below x and above it; y is 1 − x, which the caller may know better.
export function betaShares(a: number, b: number, x: number, y = 1 - x): { readonly lower: number; readonly upper: number } {
  if (x <= 0) return { lower: 0, upper: 1 };
  if (y <= 0) return { lower: 1, upper: 0 };
  if (x > (a + 1) / (a + b + 2)) {
    const { lower, upper } = betaShares(b, a, y, x);
    return { lower: upper, upper: lower };
  }
  const density = binomialDensity(a, a + b, x, y) * (b / (a + b)); // x^a·y^b / (a·B(a,b))
  const value = fraction((i) => {
    if (i === 1) return [1, 1];
    const m = (i - 1) >> 1;
    return i % 2 === 0 ? [(-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1)), 1] : [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), 1];
  });
  const lower = Math.min(1, density * value);
  return { lower, upper: 1 - lower };
}

// ---- errors ----

// e^(−x²), without what rounding x² does to it.
const bell = (x: number): number => {
  const rough = Math.trunc(x * 16) / 16;
  return Math.exp(-rough * rough) * Math.exp(-(x - rough) * (x + rough));
};

export function erf(x: number): number {
  const size = Math.abs(x);
  if (size >= 1.5) return Math.sign(x) * (1 - erfc(size));
  let term = size, sum = size;
  for (let n = 1; term > sum * EPSILON; n++) {
    term *= (2 * size * size) / (2 * n + 1);
    sum += term;
  }
  return (Math.sign(x) * 2 * bell(size) * sum) / Math.sqrt(Math.PI);
}
export function erfc(x: number): number {
  if (x < 1.5) return 1 - erf(x);
  if (x > 27.3) return 0;
  return (bell(x) / Math.sqrt(Math.PI)) * fraction((i) => (i === 1 ? [1, x] : [(i - 1) / 2, x]));
}

// ---- normal distribution ----

export const normalDensity = (z: number): number => bell(z / Math.SQRT2) / SQRT_2PI;
export const normalShare = (z: number): number => (z < 0 ? erfc(-z / Math.SQRT2) / 2 : 1 - erfc(z / Math.SQRT2) / 2);

// Where the share p lies below. An approximation, made exact by Halley's method.
export function normalQuantile(p: number): number {
  if (p === 0.5) return 0;
  if (p > 0.5) return -normalQuantile(1 - p);
  const t = Math.sqrt(-2 * Math.log(p));
  let z = -(t - (2.515517 + t * (0.802853 + t * 0.010328)) / (1 + t * (1.432788 + t * (0.189269 + t * 0.001308))));
  for (let i = 0; i < 4; i++) {
    const error = (normalShare(z) - p) / normalDensity(z);
    z -= error / (1 + (z * error) / 2);
  }
  return z;
}
