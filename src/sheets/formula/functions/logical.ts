// Logical functions, and those that choose which of their arguments to look at.
import type { CellError } from '../../model.ts';
import { compare, toLogical } from '../coerce.ts';
import { crossing } from '../operators.ts';
import { type At, type Functions, fn, fnAt, integer, type Lazy, lazy, logical, optional, raw, toMatrix, values, variadicAt } from '../signature.ts';
import { columnTotals, longColumn } from '../totals.ts';
import { isError, Lambda, Matrix, NA, Reference, type Result, VALUE, type Value, zip } from '../values.ts';

// Text in ranges and arrays is not looked at. On its own it counts if it is TRUE or FALSE, and is passed over otherwise
// (as in Excel 16; up to 2013 it was #VALUE!). Nothing that counts is #VALUE!.
const combined = (decide: (truths: number, falsehoods: number) => boolean) => variadicAt([], raw, ({ book }, ...args) => {
  let truths = 0, falsehoods = 0, inside: CellError | undefined;
  function add(value: Value, count: number): boolean {
    if (typeof value === 'number' || typeof value === 'boolean') {
      if (value) truths += count;
      else falsehoods += count;
    } else if (isError(value)) {
      inside ??= value;
      return true;
    }
    return false;
  }
  for (const arg of args) {
    if (arg instanceof Reference) {
      for (const area of arg.areas) {
        if (inside) break;
        if (longColumn(book, area)) {
          const known = columnTotals(book, area);
          if (isError(known)) inside = known;
          else {
            truths += known.truths;
            falsehoods += known.falsehoods;
          }
        } else book.each(area, (value) => add(value, 1));
      }
    } else if (arg instanceof Matrix) {
      if (inside) continue;
      for (const value of arg.values) if (add(value, 1)) break;
      if (!arg.isFull) add(arg.rest, arg.size - arg.values.length);
    } else if (!(arg instanceof Lambda)) {
      // An error passed directly takes precedence over an earlier one in a range.
      const truth = toLogical(arg ?? null);
      if (typeof truth === 'boolean') add(truth, 1);
      else if (typeof arg !== 'string') return truth;
    }
  }
  return inside ?? (truths + falsehoods ? decide(truths, falsehoods) : VALUE);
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
// IF(TRUE,A1:A3) is that range, but IFERROR(NA(),A1:A3) only the cell beside the formula.
const crossed = (result: Result, at: At): Result => (result instanceof Reference && !at.array ? crossing(result, at) : result);
const given = (branch: Lazy): Result => branch() ?? null; // left out, it is like an empty cell: IF(TRUE,,1)&"a" is "a"

const instead = (replace: (value: Value) => boolean) => fnAt([values, lazy], (at, value, other) => {
  if (!(value instanceof Matrix)) return replace(value) ? crossed(given(other), at) : value;
  if (!value.values.some(replace) && (value.isFull || !replace(value.rest))) return value;
  return zip([value, asMatrix(given(other) ?? 0, at)], ([one, two]) => (replace(one!) ? two! : one!));
});

export const functions: Functions = {
  TRUE: fn([], () => true),
  FALSE: fn([], () => false),
  NOT: fn([logical], (value) => !value),
  AND: combined((_, falsehoods) => !falsehoods),
  OR: combined((truths) => truths > 0),
  XOR: combined((truths) => truths % 2 === 1),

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
    const isSame = (one: Value, value: Value): boolean => compare(one ?? 0, value ?? 0) === 0;
    const next = (i: number): Result => {
      if (i + 1 >= args.length) return i < args.length ? given(args[i]!) : NA;
      const option = single(args[i]!(), at);
      if (subject instanceof Matrix || option instanceof Matrix) {
        const matches = zip([asMatrix(subject, at), asMatrix(option, at)], ([value, one]) => (isError(value!) ? value : isError(one!) ? one : isSame(one!, value!)));
        return choose(at, matches, [args[i + 1], () => next(i + 2)], (value) => (isError(value) ? value : value === true ? 0 : 1));
      }
      return isError(option) ? option : isSame(option, subject) ? given(args[i + 1]!) : next(i + 2);
    };
    return subject instanceof Matrix || !isError(subject) ? next(0) : subject;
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
  if (!at.array) return crossing(result, at);
  const matrix = asMatrix(result, at);
  return matrix.size === 1 ? matrix.at(0, 0) : matrix;
}
