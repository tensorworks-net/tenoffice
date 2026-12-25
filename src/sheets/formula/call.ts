// Calling a function: its arguments become what it takes, and one that takes a single value but is given an array is called
// for each value of it.
import { type At, type Definition, dereference, type Param, settle } from './signature.ts';
import { CALC, isError, Lambda, Matrix, REF, Reference, type Result, type Value } from './values.ts';

// A part of a formula, ready to be computed.
export type Run = (at: At) => Result;

// Several references where a function was called for each value of an array, as in SUBTOTAL(9,OFFSET(A1,ROW(1:9),0)).
// Seen as a matrix it has the first value of each.
class References extends Matrix {
  readonly items: readonly Result[];
  constructor(rows: number, columns: number, items: readonly Result[], at: At) {
    super(rows, columns, items.map((item) => {
      const value = dereference(item, at);
      return value instanceof Matrix ? value.at(0, 0) : value instanceof Lambda ? CALC : value;
    }));
    this.items = items;
  }
}

export function caller(definition: Definition, params: readonly Param<unknown>[], args: readonly Run[]): Run {
  const run = definition.run as (...values: unknown[]) => Result;
  const wantsAt = definition.wantsAt === true;
  const count = args.length;

  // `results` are the arguments as they came. One value each by now.
  const call = (results: readonly Result[], at: At): Result => {
    const values = new Array<unknown>(count);
    for (let i = 0; i < count; i++) {
      const param = params[i]!;
      if (param.takes === 'lazy') values[i] = () => args[i]!(at);
      else if (results[i] === undefined && param.emptyIsAbsent) values[i] = undefined;
      else {
        const value = param.convert(results[i], at);
        if (!param.errors && isError(value)) return value;
        values[i] = value;
      }
    }
    return settle(wantsAt ? run(at, ...values) : run(...values));
  };

  return (at) => {
    const results = new Array<Result>(count);
    let several = false;
    for (let i = 0; i < count; i++) {
      const param = params[i]!;
      if (param.takes === 'lazy') continue;
      const result = (results[i] = args[i]!(at));
      if (result instanceof Matrix && ((param.takes === 'value' && !param.whole) || result instanceof References)) several = true;
    }
    return several ? callForEach(params, results, call, at) : call(results, at);
  };
}

// Calls a function that takes one value for each value of the arrays it was given.
function callForEach(params: readonly Param<unknown>[], results: readonly Result[], call: (results: readonly Result[], at: At) => Result, at: At): Result {
  const lifted = results.map((result, i) => {
    if (!(result instanceof Matrix) || params[i]!.whole) return undefined;
    return params[i]!.takes === 'value' || result instanceof References ? result : undefined;
  });
  const matrices = lifted.filter((matrix) => matrix !== undefined);
  let references: Result[] | undefined;
  const [first] = matrices;
  if (matrices.length === 1 && !(first instanceof References)) { // computes only once with all that is beyond the used cells
    const items: Result[] = [];
    let special = false;
    const result = first!.map((value) => {
      const item = call(results.map((other, i) => (lifted[i] ? value : other)), at);
      items.push(item);
      if (item instanceof Reference) special = true;
      return one(item, at);
    });
    return special && result.isFull ? new References(result.rows, result.columns, items, at) : result;
  }
  const rows = Math.max(...matrices.map((matrix) => matrix.rows)), columns = Math.max(...matrices.map((matrix) => matrix.columns));
  const height = matrices.every((matrix) => matrix.rows === rows || matrix.rows === 1) ? Math.max(...matrices.map((matrix) => matrix.height)) : rows;
  const width = matrices.every((matrix) => matrix.columns === columns || matrix.columns === 1) ? Math.max(...matrices.map((matrix) => matrix.width)) : columns;
  const callAt = (row: number, column: number): Result => call(results.map((other, i) => {
    const matrix = lifted[i];
    if (!matrix) return other;
    if (matrix instanceof References && params[i]!.takes !== 'value') {
      return matrix.items[(matrix.rows === 1 ? 0 : row) * matrix.columns + (matrix.columns === 1 ? 0 : column)] ?? REF;
    }
    return matrix.spread(row, column);
  }), at);
  const values: Value[] = [];
  const items: Result[] = [];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const item = callAt(row, column);
      if (item instanceof Reference) references = items;
      items.push(item);
      values.push(one(item, at));
    }
  }
  if (height === rows && width === columns) return references ? new References(rows, columns, items, at) : new Matrix(rows, columns, values);
  return new Matrix(rows, columns, values, height, width, one(callAt(rows - 1, columns - 1), at));
}

// An array cannot hold arrays: of one inside another, the first value stays.
function one(result: Result, at: At): Value {
  const value = dereference(result, at);
  return value instanceof Matrix ? value.at(0, 0) : value instanceof Lambda ? CALC : value;
}
