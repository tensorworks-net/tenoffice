// Bessel functions of whole orders. J by its recurrence from above, I by its series, K by its integral, Y from J.

const EULER = 0.5772156649015329;

// J of the orders from 0 up, as many as matter at x.
function firstKind(x: number, order: number): number[] {
  const top = Math.max(order, Math.ceil(x));
  const start = 2 * Math.ceil((top + 20 + Math.sqrt(60 * top)) / 2);
  const list = new Array<number>(start + 2).fill(0);
  list[start] = 1e-300;
  let sum = 0;
  for (let k = start; k > 0; k--) {
    list[k - 1] = ((2 * k) / x) * list[k]! - list[k + 1]!;
    if (Math.abs(list[k - 1]!) > 1e250) {
      for (let i = k - 1; i <= start; i++) list[i]! *= 1e-250;
      sum *= 1e-250;
    }
    if ((k - 1) % 2 === 0) sum += (k === 1 ? 1 : 2) * list[k - 1]!;
  }
  return list.map((value) => value / sum);
}

export function besselJ(x: number, order: number): number {
  if (x === 0) return order === 0 ? 1 : 0;
  const size = Math.abs(x), value = size > FAR && order < size ? upTo(order, size, farWave(size, 0).j, farWave(size, 1).j) : firstKind(size, order)[order]!;
  return x < 0 && order % 2 ? -value : value;
}

// Both kinds follow from those of the two orders before.
function upTo(order: number, x: number, low: number, high: number): number {
  if (order === 0) return low;
  for (let k = 1; k < order; k++) [low, high] = [high, ((2 * k) / x) * high - low];
  return high;
}

// For large x: a wave whose size and phase are series in 1/x.
const FAR = 1000;
function farWave(x: number, order: number): { readonly j: number; readonly y: number } {
  const mu = 4 * order * order;
  let p = 1, q = 0, term = 1;
  for (let k = 1; k < 60; k++) {
    const next = (term * (mu - (2 * k - 1) ** 2)) / (k * 8 * x);
    if (Math.abs(next) > Math.abs(term) || next === 0) break;
    term = next;
    const sign = k % 4 < 2 ? 1 : -1;
    if (k % 2) q += sign * term;
    else p -= (k % 4 === 0 ? -1 : 1) * term;
  }
  const phase = x - (order / 2 + 0.25) * Math.PI, size = Math.sqrt(2 / (Math.PI * x)), sine = Math.sin(phase), cosine = Math.cos(phase);
  return { j: size * (p * cosine - q * sine), y: size * (p * sine + q * cosine) };
}

export function besselY(x: number, order: number): number {
  let low: number, high: number;
  if (x > 25) [low, high] = [farWave(x, 0).y, farWave(x, 1).y];
  else {
    const j = firstKind(x, 1), log = Math.log(x / 2) + EULER;
    low = log * j[0]!;
    high = (log - 1) * j[1]! - j[0]! / x;
    for (let k = 1; 2 * k + 1 < j.length; k++) {
      const sign = k % 2 ? 1 : -1;
      low += (2 * sign * j[2 * k]!) / k;
      high += (sign * (2 * k + 1) * j[2 * k + 1]!) / (k * (k + 1));
    }
    [low, high] = [(2 / Math.PI) * low, (2 / Math.PI) * high];
  }
  return upTo(order, x, low, high);
}

export function besselI(x: number, order: number): number {
  let term = 1;
  for (let k = 1; k <= order; k++) term *= x / (2 * k);
  let sum = term;
  for (let k = 1; k < 100_000; k++) {
    term *= (x * x) / (4 * k * (k + order));
    sum += term;
    if (Math.abs(term) <= Math.abs(sum) * 1e-17) break;
  }
  return sum;
}

// The integral of e^(−x·cosh t)·cosh(n·t). Adding up equal steps is exact here, for it is flat at both ends.
export function besselK(x: number, order: number): number {
  const step = 1 / 32;
  let sum = Math.exp(-x) / 2;
  for (let i = 1; i < 4000; i++) {
    const t = i * step;
    const term = (Math.exp(order * t - x * Math.cosh(t)) + Math.exp(-order * t - x * Math.cosh(t))) / 2;
    sum += term;
    if (term <= sum * 1e-18 && x * Math.sinh(t) > order) break;
  }
  return sum * step;
}
