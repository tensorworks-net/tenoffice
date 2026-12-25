// How functions are declared: the arguments they take, and what makes of those a result.
//
//   ROUND: fn([number, integer], (value, digits) => …)
//   SUMIF: fn([reference, any, optional(reference)], …)
//
// The declaration does the rest: how many arguments there may be, turning each into what the function wants ("5" is 5
// where a number is asked for), passing on errors, and calling the function for every value of a range or an array that
// is given where it takes one value.
import type { CellError, Workbook } from '../model.ts';
import type { SheetValues } from './cells.ts';
import { toLogical, toNumber, toText } from './coerce.ts';
import { type Area, isCell, isError, Lambda, Matrix, NUM, Reference, type Result, VALUE, type Value } from './values.ts';

// Where a formula is calculated.
export interface At {
  readonly book: Book;
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  readonly array: boolean;                 // it is an array formula, or one that spills
  readonly scope?: Scope;                  // what LET and LAMBDA have named
}
export interface Scope {
  readonly name: string;
  readonly value: Result;
  readonly outer?: Scope;
}

// The cells as formulas see them. Reading one that is still to be calculated throws, and the formula is tried again later.
export interface Book {
  readonly workbook: Workbook;
  readonly date1904: boolean;
  readonly sheets: readonly SheetValues[];
  read(sheet: number, row: number, column: number): Value;
  matrix(area: Area): Matrix;
  each(area: Area, visit: (value: Value, row: number, column: number) => boolean | void): void; // the cells that are not empty, column by column
  remember<T>(area: Area, what: string, make: () => T): T; // until a value in the area changes
  evaluate(text: string, at: At): Result;  // a formula in a string, for INDIRECT and names
  sheetIndex(name: string): number | undefined;
  formulaAt(sheet: number, row: number, column: number): string | undefined;
  hidden(sheet: number, row: number, filtered: boolean): boolean; // `filtered`: only count rows that a filter hides
}

export interface Param<T> {
  // How a range gets in. 'value': one value at a time. 'range': as it is. 'array': as a matrix, and operators in the
  // argument compute with whole ranges, even in a formula that is not an array formula.
  readonly takes: 'value' | 'range' | 'array' | 'lazy';
  readonly convert: (result: Result, at: At) => T | CellError;
  readonly optional?: boolean;
  readonly emptyIsAbsent?: boolean;        // F(a,,b) is as if the second were not there, instead of being 0
  readonly errors?: boolean;               // it wants to see errors
  readonly whole?: boolean;                // takes one value, but does by itself what an array asks for
}
export type Lazy = () => Result;

// ---- the kinds of arguments ----

const single = (result: Result): Value => (result instanceof Matrix ? result.at(0, 0) : (result as Value | undefined) ?? null);

export const number: Param<number> = { takes: 'value', convert: (result, at) => toNumber(single(result), at.book.date1904) };
export const integer: Param<number> = {
  takes: 'value',
  convert: (result, at) => {
    const value = toNumber(single(result), at.book.date1904);
    return typeof value === 'number' ? Math.trunc(value) : value;
  },
};
export const text: Param<string> = { takes: 'value', convert: (result) => toText(single(result)) };
export const logical: Param<boolean> = { takes: 'value', convert: (result) => toLogical(single(result)) };
export const scalar: Param<Exclude<Value, CellError>> = { takes: 'value', convert: (result) => single(result) as Exclude<Value, CellError> };
export const any: Param<Value> = { takes: 'value', convert: single, errors: true };
export const values: Param<Value | Matrix> = {
  takes: 'value',
  convert: (result) => (result instanceof Matrix ? result : result instanceof Lambda ? VALUE : (result as Value | undefined) ?? null),
  errors: true,
  whole: true,
};

// Ranges and arrays as a matrix. The operators inside such an argument work on arrays.
export const matrix: Param<Matrix> = { takes: 'array', convert: toMatrix };
// The same, for functions that Excel does not do that for.
export const range: Param<Matrix> = { takes: 'range', convert: toMatrix };
export const raw: Param<Result> = { takes: 'range', convert: (result) => result as Exclude<Result, CellError>, errors: true };
export const reference: Param<Reference> = {
  takes: 'range',
  convert: (result) => (result instanceof Reference ? result : isError(result) ? result : VALUE),
};
export const lambda: Param<Lambda> = {
  takes: 'range',
  convert: (result) => (result instanceof Lambda ? result : isError(result) ? result : VALUE),
};
export const lazy: Param<Lazy> = { takes: 'lazy', convert: () => VALUE };

// Every number in a range or an array, whatever else is there. Given on its own, text and logical values count too.
export const numbers: Param<number[]> = {
  takes: 'range',
  convert: (result, at) => {
    const list: number[] = [];
    return eachNumber(result, at, (value) => void list.push(value)) ?? list;
  },
};
export const arrayNumbers: Param<number[]> = { ...numbers, takes: 'array' };
// As `numbers`, but in ranges text is 0 and TRUE is 1.
export const numbersA: Param<number[]> = {
  takes: 'range',
  convert: (result, at) => {
    if (!(result instanceof Reference || result instanceof Matrix)) return numbers.convert(result, at);
    const list: number[] = [];
    let failure: CellError | undefined;
    eachValue(result, at, (value) => {
      if (isError(value)) failure ??= value;
      else list.push(typeof value === 'number' ? value : value === true ? 1 : 0);
    });
    return failure ?? list;
  },
};

export const optional = <T>(param: Param<T>): Param<T | undefined> => ({ ...param, optional: true });
export const omittable = <T>(param: Param<T>): Param<T | undefined> => ({ ...param, optional: true, emptyIsAbsent: true });

export function toMatrix(result: Result, at: At): Matrix | CellError {
  if (result instanceof Matrix) return result;
  if (result instanceof Reference) return result.areas.length === 1 ? at.book.matrix(result.areas[0]!) : VALUE;
  if (result instanceof Lambda) return VALUE;
  return isError(result) ? result : new Matrix(1, 1, [result ?? null]);
}

// The one value of a cell or a matrix of one; a matrix for more.
export function dereference(result: Result, at: At): Value | Matrix | Lambda {
  if (result instanceof Reference) {
    const [area] = result.areas;
    if (result.areas.length !== 1 || !area) return VALUE;
    return isCell(area) ? at.book.read(area.sheet, area.top, area.left) : at.book.matrix(area);
  }
  return result ?? null;
}

// All values that are not empty cells.
export function eachValue(result: Result, at: At, visit: (value: Value) => void): void {
  if (result instanceof Reference) for (const area of result.areas) at.book.each(area, visit);
  else if (result instanceof Matrix) {
    for (const value of result.values) visit(value);
    if (!result.isFull && result.rest !== null) for (let i = result.size - result.values.length; i > 0; i--) visit(result.rest);
  } else if (!(result instanceof Lambda)) visit(result ?? null);
}

export function eachNumber(result: Result, at: At, visit: (value: number) => void): CellError | undefined {
  if (result instanceof Reference) {
    let failure: CellError | undefined;
    for (const area of result.areas) {
      at.book.each(area, (value) => {
        if (typeof value === 'number') visit(value);
        else if (isError(value)) {
          failure = value;
          return true;
        }
        return false;
      });
      if (failure) return failure;
    }
    return undefined;
  }
  if (result instanceof Matrix) {
    for (const value of result.values) {
      if (typeof value === 'number') visit(value);
      else if (isError(value)) return value;
    }
    if (!result.isFull) {
      if (isError(result.rest)) return result.rest;
      if (typeof result.rest === 'number') for (let i = result.size - result.values.length; i > 0; i--) visit(result.rest);
    }
    return undefined;
  }
  if (result instanceof Lambda) return VALUE;
  const value = toNumber(result ?? null, at.book.date1904);
  if (typeof value !== 'number') return value;
  visit(value);
  return undefined;
}

// ---- declaring ----

export interface Definition {
  readonly params: readonly Param<unknown>[];
  readonly rest?: Param<unknown>;          // any number more of these
  readonly run: (...args: never[]) => Result;
  readonly wantsAt?: boolean;              // `run` gets where it is as its first argument
  readonly volatile?: boolean;             // its result may change though nothing it was given did
  readonly position?: boolean;             // it depends on where rows and columns are, or on whether they are hidden
}
export type Functions = Readonly<Record<string, Definition>>;
type Options = Pick<Definition, 'volatile' | 'position'>;

type AnyParams = readonly Param<unknown>[];
type Values<P extends AnyParams> = { -readonly [K in keyof P]: P[K] extends Param<infer T> ? T : never };

export const fn = <const P extends AnyParams>(params: P, run: (...args: Values<P>) => Result, options?: Options): Definition =>
  ({ params, run: run as Definition['run'], ...options });

// One that needs to know where it is, or to read cells.
export const fnAt = <const P extends AnyParams>(params: P, run: (at: At, ...args: Values<P>) => Result, options?: Options): Definition =>
  ({ params, run: run as unknown as Definition['run'], wantsAt: true, ...options });

// One that takes any number of its last argument.
export const variadic = <const P extends AnyParams, T>(params: P, rest: Param<T>, run: (...args: [...Values<P>, ...T[]]) => Result, options?: Options): Definition =>
  ({ params, rest, run: run as unknown as Definition['run'], ...options });
export const variadicAt = <const P extends AnyParams, T>(params: P, rest: Param<T>, run: (at: At, ...args: [...Values<P>, ...T[]]) => Result, options?: Options): Definition =>
  ({ params, rest, run: run as unknown as Definition['run'], wantsAt: true, ...options });

export const fewestArguments = (definition: Definition): number => definition.params.filter((param) => !param.optional).length;
export const mostArguments = (definition: Definition): number => (definition.rest ? 255 : definition.params.length);

// Numbers that are none, or too large, are an error.
export const settle = (result: Result): Result => (typeof result === 'number' && !Number.isFinite(result) ? NUM : result === 0 ? 0 : result);
