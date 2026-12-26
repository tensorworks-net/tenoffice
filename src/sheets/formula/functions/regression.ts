// Least squares, for LINEST and TREND. Solved by Householder's reflections, which lose less than the normal equations do.
import { maxOf } from '../../../core/lists.ts';
import { type Grid, transpose } from './linear.ts';

const TINY = 1e-8;                        // what is left of a variable, for it to say something new

export interface Fit {
  readonly factors: readonly number[];     // for each variable, then the constant
  readonly errors: readonly number[];      // their standard errors
  readonly residual: number;               // the sum of squares that is not explained
  readonly explained: number;
  readonly freedom: number;
}

// `xs` has a row for each value of `ys`, and a column for each variable. Variables that say nothing new get 0; the largest
// are taken first, so that of two that say the same the smaller one goes, as in Excel.
export function fit(ys: readonly number[], xs: Grid, constant: boolean): Fit {
  const count = ys.length, variables = xs[0]!.length;
  const average = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0) / count;
  const columns = transpose(xs);
  const centers = columns.map((column) => (constant ? average(column) : 0)), center = constant ? average(ys) : 0;
  const a = columns.map((column, i) => column.map((value) => value - centers[i]!));
  const b = ys.map((value) => value - center);
  const lengthOf = (column: readonly number[], from: number): number => { let sum = 0; for (let i = from; i < column.length; i++) sum = Math.hypot(sum, column[i]!); return sum; };
  const sizes = a.map((column) => lengthOf(column, 0));

  // QR: after this the upper part of `a` is R, with its diagonal in `diagonal`.
  const diagonal: number[] = [];
  const used: number[] = [];               // the variables, in the order of the rows of R
  while (used.length < Math.min(count, variables)) {
    const row = used.length;
    const rest = a.map((column, i) => (used.includes(i) ? 0 : lengthOf(column, row)));
    rest.forEach((size, i) => void (rest[i] = size <= sizes[i]! * TINY ? 0 : size));
    const i = rest.indexOf(maxOf(rest)), size = rest[i]!, column = a[i]!;
    if (size === 0) break;
    const alpha = column[row]! > 0 ? -size : size;
    const reflector = column.slice(row);
    reflector[0]! -= alpha;
    const scale = reflector.reduce((total, value) => total + value * value, 0);
    const reflect = (list: number[]): void => {
      let product = 0;
      for (let k = 0; k < reflector.length; k++) product += reflector[k]! * list[row + k]!;
      for (let k = 0; k < reflector.length; k++) list[row + k]! -= (2 * product * reflector[k]!) / scale;
    };
    for (let j = 0; j < variables; j++) if (j !== i && !used.includes(j)) reflect(a[j]!);
    reflect(b);
    diagonal.push(alpha);
    used.push(i);
  }

  const factors = new Array<number>(variables).fill(0);
  for (let row = used.length - 1; row >= 0; row--) {
    let value = b[row]!;
    for (const j of used.slice(row + 1)) value -= a[j]![row]! * factors[j]!;
    factors[used[row]!] = value / diagonal[row]!;
  }

  const residual = b.slice(used.length).reduce((total, value) => total + value * value, 0);
  const total = ys.reduce((sum, value) => sum + (value - center) ** 2, 0);
  const freedom = count - Math.max(1, used.length) - (constant ? 1 : 0);
  const spread = freedom > 0 ? residual / freedom : 0;

  // The inverse of R gives how certain the factors are.
  const inverse = new Map<number, number[]>(); // rows of R^-1, by variable
  used.forEach((variable, row) => {
    const line = new Array<number>(used.length).fill(0);
    line[row] = 1 / diagonal[row]!;
    for (let j = row + 1; j < used.length; j++) {
      let value = 0;
      for (let k = row; k < j; k++) value += line[k]! * a[used[j]!]![k]!;
      line[j] = -value / diagonal[j]!;
    }
    inverse.set(variable, line);
  });
  const errors = factors.map((_, i) => Math.sqrt(spread * (inverse.get(i)?.reduce((sum, value) => sum + value * value, 0) ?? 0)));
  if (constant) {
    factors.push(center - factors.reduce((sum, factor, i) => sum + factor * centers[i]!, 0));
    let variance = 1 / count;
    for (let k = 0; k < used.length; k++) {
      let value = 0;
      for (const i of used) value += centers[i]! * inverse.get(i)![k]!;
      variance += value * value;
    }
    errors.push(Math.sqrt(spread * variance));
  } else factors.push(0);
  return { factors, errors, residual, explained: Math.max(0, total - residual), freedom };
}
