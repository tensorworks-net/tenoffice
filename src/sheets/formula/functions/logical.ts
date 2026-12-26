// Logical functions, and those that choose which of their arguments to look at.
import type { CellError } from '../../model.ts';
import { compare, toLogical } from '../coerce.ts';
import { type At, eachValue, type Functions, fn, fnAt, integer, type Lazy, lazy, logical, optional, raw, toMatrix, values, variadicAt } from '../signature.ts';
import { isError, Lambda, Matrix, NA, Reference, type Result, VALUE, type Value, zip } from '../values.ts';

// Text in ranges and arrays is not looked at. On its own it counts if it is TRUE or FALSE, and is passed over otherwise
// (as in Excel 16; up to 2013 it was #VALUE!). Nothing that counts is #VALUE!.
function truths(args: readonly Result[], at: At): boolean[] | CellError {
  const list: boolean[] = [];
  for (const arg of args) {
    let failure: CellError | undefined;
    const several = arg instanceof Reference || arg instanceof Matrix;
    eachValue(arg, at, (value) => {
      if (failure || (several && (typeof value === 'string' || value === null))) return;
      const truth = toLogical(value);
      if (typeof truth === 'boolean') list.push(truth);
      else if (typeof value !== 'string') failure = truth;
    });
    if (failure) return failure;
  }
  return list.length ? list : VALUE;
}
const combined = (decide: (truths: readonly boolean[]) => boolean) => variadicAt([], raw, (at, ...args) => {
  const list = truths(args, at);
  return isError(list) ? list : decide(list);
});

const asMatrix = (result: Result, at: At): Matrix => {
  const matrix = toMatrix(result, at);
  return matrix instanceof Matrix ? matrix : new Matrix(1, 1, [matrix]);
};

// Where a condition is an array, all branches are calculated, and each value comes from the one it asks for.
function choose(at: At, selector: Matrix, branches: readonly (Lazy | undefined)[], pick: (value: Value) => number | CellError): Result {
  const matrices = branches.map((branch) => (branch ? asMatrix(branch(), at) : new Matrix(1, 1, [NA])));
  return zip([selector, ...matrices], ([value, ...options]) => {
    const index = pick(value!);
    return typeof index === 'number' ? options[index] ?? (index < options.length ? 0 : VALUE) : index;
  });
}
const given = (branch: Lazy): Result => branch() ?? null; // left out, it is like an empty cell: IF(TRUE,,1)&"a" is "a"

const instead = (replace: (value: Value) => boolean) => fnAt([values, lazy], (at, value, other) => {
  if (!(value instanceof Matrix)) return replace(value) ? given(other) : value;
  if (!value.values.some(replace) && (value.isFull || !replace(value.rest))) return value;
  return zip([value, asMatrix(given(other) ?? 0, at)], ([one, two]) => (replace(one!) ? two! : one!));
});

export const functions: Functions = {
  TRUE: fn([], () => true),
  FALSE: fn([], () => false),
  NOT: fn([logical], (value) => !value),
  AND: combined((list) => list.every(Boolean)),
  OR: combined((list) => list.some(Boolean)),
  XOR: combined((list) => list.filter(Boolean).length % 2 === 1),

  IF: fnAt([values, optional(lazy), optional(lazy)], (at, condition, yes = () => true, no = () => false) => {
    if (condition instanceof Matrix) {
      return choose(at, condition, [yes, no], (value) => {
        const truth = toLogical(value);
        return typeof truth === 'boolean' ? (truth ? 0 : 1) : truth;
      });
    }
    const truth = toLogical(condition);
    return typeof truth === 'boolean' ? given(truth ? yes : no) : truth;
  }),
  IFERROR: instead(isError),
  IFNA: instead((value) => isError(value) && value.error === '#N/A'),

  IFS: variadicAt([], lazy, (at, ...args) => {
    if (args.length < 2 || args.length % 2) return VALUE;
    const next = (i: number): Result => {
      if (i >= args.length) return NA;
      const condition = single(args[i]!(), at);
      if (condition instanceof Matrix) {
        return choose(at, condition, [args[i + 1], () => next(i + 2)], (value) => {
          const truth = toLogical(value);
          return typeof truth === 'boolean' ? (truth ? 0 : 1) : truth;
        });
      }
      const truth = toLogical(condition);
      return typeof truth === 'boolean' ? (truth ? given(args[i + 1]!) : next(i + 2)) : truth;
    };
    return next(0);
  }),
  SWITCH: variadicAt([values], lazy, (at, subject, ...args) => {
    const last = args.length % 2 ? args.at(-1) : undefined;
    const answer = (value: Value): Lazy | CellError => {
      if (isError(value)) return value;
      for (let i = 0; i + 1 < args.length; i += 2) {
        const option = single(args[i]!(), at);
        const one = option instanceof Matrix ? option.at(0, 0) : option;
        if (isError(one)) return one;
        if (typeof one === typeof value || one === null || value === null ? compare(one, value) === 0 : false) return args[i + 1]!;
      }
      return last ?? NA;
    };
    if (subject instanceof Matrix) {
      return subject.map((value) => {
        const found = answer(value);
        return typeof found === 'function' ? asMatrix(given(found), at).at(0, 0) : found;
      });
    }
    const found = answer(subject);
    return typeof found === 'function' ? given(found) : found;
  }),
  CHOOSE: variadicAt([values], lazy, (at, index, ...options) => {
    if (index instanceof Matrix) {
      return choose(at, index, options, (value) => {
        const number = integer.convert(value, at);
        return typeof number === 'number' ? (number < 1 ? VALUE : number - 1) : number;
      });
    }
    const number = integer.convert(index, at);
    if (typeof number !== 'number') return number;
    const option = options[number - 1];
    return option ? given(option) : VALUE;
  }),
};

// One value, or a matrix, with ranges crossed as the formula does.
function single(result: Result, at: At): Value | Matrix {
  if (result instanceof Lambda) return VALUE;
  if (!(result instanceof Reference)) return result ?? null;
  const matrix = asMatrix(result, at);
  if (matrix.size === 1) return matrix.at(0, 0);
  if (at.array) return matrix;
  const area = result.areas[0]!;
  return area.left === area.right ? matrix.at(at.row - area.top, 0) : matrix.at(0, at.column - area.left);
}
