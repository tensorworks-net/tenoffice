// Discrete Fourier transforms for Calc's FOURIER and the autocorrelation in FORECAST.ETS.
import type { CellError } from '../../model.ts';
import { isError, Matrix, NUM, roomFor, VALUE } from '../values.ts';
import { sumOf } from './series.ts';

const padded = (n: number): number => 2 ** Math.ceil(Math.log2(2 * n - 1));

// Iterative radix two, in place. Each rotation is shared by every block of that size.
function fft(real: Float64Array, imaginary: Float64Array, inverse = false): void {
  const n = real.length;
  for (let i = 1, reverse = 0; i < n; i++) {
    let bit = n >> 1;
    while (reverse & bit) {
      reverse ^= bit;
      bit >>= 1;
    }
    reverse |= bit;
    if (i >= reverse) continue;
    const a = real[i]!, b = imaginary[i]!;
    real[i] = real[reverse]!;
    imaginary[i] = imaginary[reverse]!;
    real[reverse] = a;
    imaginary[reverse] = b;
  }
  for (let half = 1; half < n; half *= 2) {
    const unit = (inverse ? Math.PI : -Math.PI) / half;
    for (let j = 0; j < half; j++) {
      const c = 2 * j === half ? 0 : Math.cos(j * unit), s = Math.sin(j * unit);
      for (let i = j; i < n; i += 2 * half) {
        const k = i + half, a = real[i]!, b = imaginary[i]!;
        const x = c * real[k]! - s * imaginary[k]!, y = c * imaginary[k]! + s * real[k]!;
        real[i] = a + x;
        imaginary[i] = b + y;
        real[k] = a - x;
        imaginary[k] = b - y;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    real[i] = real[i]! / n;
    imaginary[i] = imaginary[i]! / n;
  }
}

// Bluestein's identity 2jk = j² + k² - (j-k)² turns any length, including a prime,
// into one convolution. Reduce the square before taking the angle to preserve precision.
function chirp(real: Float64Array, imaginary: Float64Array, n: number, inverse: boolean): void {
  const size = real.length, factor = (inverse ? Math.PI : -Math.PI) / n;
  // The DC and (for even n) Nyquist components require no rotations. Near the real
  // axis even a tiny error can change the reported phase by a full turn.
  const scale = inverse ? n : 1;
  const dcX = sumOf(n, (i) => real[i]!) / scale, dcY = sumOf(n, (i) => imaginary[i]!) / scale;
  const alternating = (values: Float64Array) => n % 2 ? 0 : sumOf(n, (i) => i % 2 ? -values[i]! : values[i]!) / scale;
  const nx = alternating(real), ny = alternating(imaginary);
  const kernelX = new Float64Array(size), kernelY = new Float64Array(size);
  const cosine = new Float64Array(n), sine = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const angle = factor * ((i * i) % (2 * n)), c = Math.cos(angle), s = Math.sin(angle);
    cosine[i] = c;
    sine[i] = s;
    const a = real[i]!, b = imaginary[i]!;
    real[i] = a * c - b * s;
    imaginary[i] = a * s + b * c;
    kernelX[i] = c;
    kernelY[i] = -s;
    if (i) {
      kernelX[size - i] = c;
      kernelY[size - i] = -s;
    }
  }
  fft(real, imaginary);
  fft(kernelX, kernelY);
  for (let i = 0; i < size; i++) {
    const a = real[i]!, b = imaginary[i]!, c = kernelX[i]!, s = kernelY[i]!;
    real[i] = a * c - b * s;
    imaginary[i] = a * s + b * c;
  }
  fft(real, imaginary, true);
  real[0] = dcX;
  imaginary[0] = dcY;
  for (let i = 1; i < n; i++) {
    const a = real[i]!, b = imaginary[i]!, c = cosine[i]!, s = sine[i]!;
    real[i] = (a * c - b * s) / scale;
    imaginary[i] = (a * s + b * c) / scale;
  }
  if (!(n % 2)) {
    real[n / 2] = nx;
    imaginary[n / 2] = ny;
  }
}

export function fourier(values: Matrix, byColumn: boolean, inverse = false, polar = false, least = 0): Matrix | CellError {
  const n = byColumn ? values.rows : values.columns, parts = byColumn ? values.columns : values.rows;
  if (!n || !parts || parts > 2) return VALUE;
  if (!values.isFull && values.rest === null && values.values.every((v) => typeof v === 'number')) return VALUE;
  const out = roomFor(n, 2);
  const size = n & (n - 1) ? padded(n) : n, real = new Float64Array(size), imaginary = new Float64Array(size);
  for (let i = 0; i < n; i++) {
    const a = byColumn ? values.at(i, 0) : values.at(0, i);
    const b = parts === 1 ? 0 : byColumn ? values.at(i, 1) : values.at(1, i);
    if (typeof a !== 'number') return isError(a) ? a : VALUE;
    if (typeof b !== 'number') return isError(b) ? b : VALUE;
    real[i] = a;
    imaginary[i] = b;
  }
  if (size === n) fft(real, imaginary, inverse);
  else chirp(real, imaginary, n, inverse);
  for (let i = 0; i < n; i++) {
    let a = real[i]!, b = imaginary[i]!;
    if (polar) {
      const magnitude = Math.hypot(a, b);
      b = magnitude < least ? 0 : Math.atan2(b, a);
      a = magnitude < least ? 0 : magnitude;
    }
    out[byColumn ? 2 * i : i] = Number.isFinite(a) ? a : NUM;
    out[byColumn ? 2 * i + 1 : i + n] = Number.isFinite(b) ? b : NUM;
  }
  return new Matrix(byColumn ? n : 2, byColumn ? 2 : n, out);
}

// The inverse transform of the power spectrum gives the dot products at all lags.
// Padding prevents the beginning and end of the history from wrapping onto each other.
export function correlations(values: readonly number[]): Float64Array {
  const size = padded(values.length), real = new Float64Array(size), imaginary = new Float64Array(size);
  real.set(values);
  fft(real, imaginary);
  for (let i = 0; i < size; i++) {
    real[i] = real[i]! * real[i]! + imaginary[i]! * imaginary[i]!;
    imaginary[i] = 0;
  }
  fft(real, imaginary, true);
  return real;
}
