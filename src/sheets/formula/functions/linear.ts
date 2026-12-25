// Matrices of plain numbers: solving, inverting, determinants.
import type { CellError } from '../../model.ts';
import { isError, Matrix, NUM, VALUE } from '../values.ts';

export type Grid = number[][];

// The numbers of a matrix that has nothing else in it.
export function numbersOf(matrix: Matrix): Grid | CellError {
  const rows: Grid = [];
  for (let row = 0; row < matrix.rows; row++) {
    const list: number[] = [];
    for (let column = 0; column < matrix.columns; column++) {
      const value = matrix.at(row, column);
      if (typeof value !== 'number') return isError(value) ? value : VALUE;
      list.push(value);
    }
    rows.push(list);
  }
  return rows;
}
export const matrixOf = (grid: Grid): Matrix => Matrix.from(grid.map((row) => row.map((value) => (Number.isFinite(value) ? value : NUM))));

// Gauss's elimination on `left`, doing the same to `right`. Gives the determinant; both are changed.
export function eliminate(left: Grid, right: Grid): number {
  const size = left.length;
  let determinant = 1;
  for (let pivot = 0; pivot < size; pivot++) {
    let best = pivot;
    for (let row = pivot + 1; row < size; row++) if (Math.abs(left[row]![pivot]!) > Math.abs(left[best]![pivot]!)) best = row;
    if (left[best]![pivot] === 0) return 0;
    if (best !== pivot) {
      [left[pivot], left[best]] = [left[best]!, left[pivot]!];
      if (right.length) [right[pivot], right[best]] = [right[best]!, right[pivot]!];
      determinant = -determinant;
    }
    const head = left[pivot]!, value = head[pivot]!;
    determinant *= value;
    for (let row = pivot + 1; row < size; row++) {
      const line = left[row]!, factor = line[pivot]! / value;
      if (factor === 0) continue;
      for (let column = pivot; column < size; column++) line[column]! -= factor * head[column]!;
      if (right.length) for (let column = 0; column < right[row]!.length; column++) right[row]![column]! -= factor * right[pivot]![column]!;
    }
  }
  return determinant;
}

// What `left` has to be multiplied by to give `right`; undefined if there is no answer.
export function solve(left: Grid, right: Grid): Grid | undefined {
  const a = left.map((row) => [...row]), b = right.map((row) => [...row]);
  const determinant = eliminate(a, b);
  if (determinant === 0 || !Number.isFinite(determinant)) return undefined;
  for (let row = a.length - 1; row >= 0; row--) {
    for (let column = 0; column < b[row]!.length; column++) {
      let value = b[row]![column]!;
      for (let k = row + 1; k < a.length; k++) value -= a[row]![k]! * b[k]![column]!;
      b[row]![column] = value / a[row]![row]!;
    }
  }
  return b;
}

export const identity = (size: number): Grid => Array.from({ length: size }, (_, row) => Array.from({ length: size }, (__, column) => (row === column ? 1 : 0)));

export function inverse(grid: Grid): Grid | CellError {
  return grid.length !== grid[0]!.length ? VALUE : solve(grid, identity(grid.length)) ?? NUM;
}

export const multiply = (a: Grid, b: Grid): Grid =>
  a.map((row) => b[0]!.map((_, column) => row.reduce((total, value, k) => total + value * b[k]![column]!, 0)));
export const transpose = (grid: Grid): Grid => grid[0]!.map((_, column) => grid.map((row) => row[column]!));
