// Calling a function: its arguments become what it takes, and one that takes a single value but is given an array is called
// for each value of it.
import { type At, type Definition, dereference, type Param, settle, severalCells } from './signature.ts';
import type { CellError } from '../model.ts';
import { CALC, hasCells, isError, Lambda, Matrix, overlay, REF, Reference, type Result, VALUE, type Value } from './values.ts';

// A part of a formula, ready to be computed.
export type Run = (at: At) => Result;

// Several references where a function was called for each value of an array, as in SUBTOTAL(9,OFFSET(A1,ROW(1:9),0)).
// Each reference is #VALUE! when shown in a cell. Aggregates like SUM use the first value of each instead.
class References extends Matrix {
  readonly items: readonly Result[];
  constructor(rows: number, columns: number, items: readonly Result[], at: At) {
    super(rows, columns, items.map((item) => at.array && item instanceof Reference ? VALUE : one(item, at)));
    this.items = items;
  }
  argument(param: Param<unknown>, at: At): Matrix {
    // SUMPRODUCT and other functions pairing two lists skip references as nonnumeric, but keep actual errors.
    if (param === severalCells) return new Matrix(this.rows, this.columns, this.items.map((item) => item instanceof Reference ? '' : one(item, at)));
    if (at.array && param.whole && param.takes !== 'value') return new Matrix(this.rows, this.columns, this.items.map((item) => one(item, at)));
    return this;
  }
}

export function caller(definition: Definition, params: readonly Param<unknown>[], args: readonly Run[]): Run {
  const run = definition.run as (...values: unknown[]) => Result;
  const wantsAt = definition.wantsAt === true;
  const count = args.length;

  // `results` are the arguments as they came. One value each by now.
  const call = (results: readonly Result[], at: At): Result => {
    const values = new Array<unknown>(count);
    let inside: CellError | undefined;
    for (let i = 0; i < count; i++) {
      const param = params[i]!;
      if (param.takes === 'lazy') values[i] = () => args[i]!(at);
      else if (results[i] === undefined && param.emptyIsAbsent) values[i] = undefined;
      else {
        const value = param.convert(results[i], at);
        if (!param.errors && isError(value)) {
          if (definition.inOrder || !hasCells(results[i])) return value;
          inside ??= value;
        }
        values[i] = value;
      }
    }
    return inside ?? settle(wantsAt ? run(at, ...values) : run(...values));
  };

  return (at) => {
    const results = new Array<Result>(count);
    let several = false;
    for (let i = 0; i < count; i++) {
      const param = params[i]!;
      if (param.takes === 'lazy') continue;
      const given = args[i]!(at);
      const result = (results[i] = given instanceof References ? given.argument(param, at) : given);
      if (result instanceof Matrix && (isForOne(param) || isForEach(result, param, at))) several = true;
    }
    return several ? callForEach(params, results, call, at, definition.places === true) : call(results, at);
  };
}

const isForEach = (result: Matrix, { whole, takes, errors }: Param<unknown>, { array }: At): boolean =>
  result instanceof References && (array ? takes === 'range' && !whole && !errors : !(whole && takes === 'value'));
const isForOne = ({ takes, whole, each }: Param<unknown>): boolean => each ?? (takes === 'value' && !whole);

// Calls a function that takes one value for each value of the arrays it was given.
function callForEach(
  params: readonly Param<unknown>[], results: readonly Result[], call: (results: readonly Result[], at: At) => Result, at: At, places: boolean,
): Result {
  const lifted = results.map((result, i) => {
    if (!(result instanceof Matrix)) return undefined;
    return isForOne(params[i]!) || isForEach(result, params[i]!, at) ? result : undefined;
  });
  const { rows, columns, height, width, items, rest } = overlay(lifted.filter((matrix) => matrix !== undefined), (row, column) => call(results.map((other, i) => {
    const matrix = lifted[i];
    if (!matrix) return other;
    if (matrix instanceof References && !isForOne(params[i]!)) {
      return matrix.items[(matrix.rows === 1 ? 0 : row) * matrix.columns + (matrix.columns === 1 ? 0 : column)] ?? REF;
    }
    return matrix.spread(row, column);
  }), at));
  if (places && height === rows && width === columns && items.some((item) => item instanceof Reference)) return new References(rows, columns, items, at);
  return new Matrix(rows, columns, items.map((item) => one(item, at)), height, width, one(rest, at));
}

// An array cannot hold arrays: of one inside another, the first value stays.
function one(result: Result, at: At): Value {
  const value = dereference(result, at);
  return value instanceof Matrix ? value.at(0, 0) : value instanceof Lambda ? CALC : value;
}
