import { expect, test } from 'vitest';
import { results } from '../testing.ts';
import { DIV0, Matrix, VALUE } from '../values.ts';
import { correlations, fourier } from './fourier.ts';

test('Calc groups Fourier samples by column or row and clips only in polar coordinates', async () => {
  const cases = {
    'FOURIER({1;2;3;4},TRUE)': [[10, 0], [-2, 2], [-2, 0], [-2, -2]],
    'FOURIER({1,2,3,4},FALSE,TRUE)': [[2.5, -0.5, -0.5, -0.5], [0, -0.5, 0, 0.5]],
    'FOURIER({1,2;3,4},FALSE)': [[3, -1], [7, -1]],
    'FOURIER({1,2;3,4},TRUE)': [[4, 6], [-2, -2]],
    'INDEX(FOURIER({1;2;3;4},TRUE,FALSE,TRUE),2,1)': 2.82842712474619,
    'INDEX(FOURIER({1;2;3;4},TRUE,FALSE,TRUE),2,2)': 2.35619449019235,
    'INDEX(FOURIER({1;0;0;0},TRUE,FALSE,TRUE,1),2,1)': 1,
    'INDEX(FOURIER({1;0;0;0},TRUE,FALSE,TRUE,5),2,1)': 0,
    'INDEX(FOURIER({1;0;0;0},TRUE,FALSE,FALSE,5),2,1)': 1,
    'FOURIER({1;2;3},FALSE)': '#VALUE!',
    'FOURIER({1;"x";3},TRUE)': '#VALUE!',
    'FOURIER(A1:A3,TRUE)': '#VALUE!',
  };
  expect(await results(cases)).toEqual(cases);
  expect(fourier(Matrix.column([1, DIV0]), true)).toBe(DIV0);
  expect(fourier(new Matrix(1_048_576, 1, [1], 1), true)).toBe(VALUE);
});

function transformed(values: Matrix, inverse = false): Matrix {
  const matrix = fourier(values, true, inverse);
  if (!(matrix instanceof Matrix)) throw new Error(matrix.error);
  return matrix;
}

const samples = (n: number) => Matrix.build(n, 2, (i, j) => Math.sin(i / 7 + j) + (i * (j + 3)) % 31);

test('forward and inverse transforms agree with direct sums for odd and even lengths', () => {
  for (const n of [1, 2, 3, 5, 7, 8, 10, 12, 31, 32, 37, 61, 127]) for (const inverse of [false, true]) {
    const source = samples(n), result = transformed(source, inverse);
    let error = 0;
    for (let k = 0; k < n; k++) {
      let real = 0, imaginary = 0;
      for (let i = 0; i < n; i++) {
        const angle = (inverse ? 2 : -2) * Math.PI * ((i * k) % n) / n, c = Math.cos(angle), s = Math.sin(angle);
        const a = source.at(i, 0) as number, b = source.at(i, 1) as number;
        real += a * c - b * s;
        imaginary += a * s + b * c;
      }
      const scale = inverse ? n : 1;
      error = Math.max(error, Math.abs((result.at(k, 0) as number) - real / scale), Math.abs((result.at(k, 1) as number) - imaginary / scale));
    }
    expect(error).toBeLessThan(1e-9);
  }
  expect(transformed(Matrix.column([1, 2, 3])).values.slice(0, 2)).toEqual([6, 0]);
  expect(transformed(Matrix.column([1, 2, 3, 4, 5, 6])).values.slice(6, 8)).toEqual([-3, 0]);
});

test('complex series round trip for long prime lengths and powers of two', () => {
  for (const n of [8191, 16384]) {
    const original = samples(n), back = transformed(transformed(original), true);
    let error = 0;
    for (let i = 0; i < original.size; i++) error = Math.max(error, Math.abs((back.values[i] as number) - (original.values[i] as number)));
    expect(error).toBeLessThan(1e-10);
  }
});

test('a forecast compares only overlapping samples at each lag', () => {
  const data = Array.from({ length: 2013 }, (_, i) => i % 21 - 8), products = correlations(data);
  for (const lag of [0, 1, 2, 97, 2000, 2012]) {
    let expected = 0;
    for (let i = lag; i < data.length; i++) expected += data[i]! * data[i - lag]!;
    expect(products[lag]).toBeCloseTo(expected, 8);
  }
});
