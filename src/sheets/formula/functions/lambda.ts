// Functions that call a LAMBDA for each value, row or column.
import type { CellError } from '../../model.ts';
import { type At, type Functions, fnAt, integer, lambda, matrix, optional, raw, toMatrix, variadicAt } from '../signature.ts';
import { CALC, isError, Lambda, Matrix, type Result, VALUE, type Value } from '../values.ts';

// What a call gives has to be one value to have a place in an array.
function one(result: Result, at: At): Value {
  const value = toMatrix(result, at);
  return isError(value) ? value : value.size === 1 ? value.at(0, 0) : CALC;
}

export const functions: Functions = {
  MAP: variadicAt([matrix], raw, (at, first, ...rest) => {
    const call = rest.pop();
    if (!(call instanceof Lambda)) return VALUE;
    const matrices = [first, ...rest.map((arg) => toMatrix(arg, at))];
    const failure = matrices.find((one): one is CellError => !(one instanceof Matrix));
    if (failure) return failure;
    if (matrices.length < call.fewest || matrices.length > call.most) return VALUE;
    const all = matrices as Matrix[];
    const rows = Math.max(...all.map((one) => one.rows)), columns = Math.max(...all.map((one) => one.columns));
    if (all.length === 1) return first.map((value) => one(call.call([value]), at));
    return Matrix.build(rows, columns, (row, column) => one(call.call(all.map((matrix) => matrix.spread(row, column))), at));
  }),
  REDUCE: fnAt([optional(raw), matrix, lambda], (_, start, values, call) => {
    let sum: Result = start;
    for (const value of values.stored().values) sum = call.call([sum, value]);
    return sum;
  }),
  SCAN: fnAt([optional(raw), matrix, lambda], (at, start, values, call) => {
    let sum: Result = start;
    return values.stored().map((value) => one((sum = call.call([sum, value])), at));
  }),
  BYROW: fnAt([matrix, lambda], (at, values, call) =>
    Matrix.build(values.stored().rows, 1, (row) => one(call.call([Matrix.row(values.row(row))]), at))),
  BYCOL: fnAt([matrix, lambda], (at, values, call) =>
    Matrix.build(1, values.stored().columns, (_, column) => one(call.call([Matrix.column(values.column(column))]), at))),
  MAKEARRAY: fnAt([integer, integer, lambda], (at, rows, columns, call) =>
    (rows < 1 || columns < 1 ? VALUE : Matrix.build(rows, columns, (row, column) => one(call.call([row + 1, column + 1]), at)))),
};
