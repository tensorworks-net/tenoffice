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
import { ascending } from './functions/series.ts';
import { columnTotals, longColumn, type Totals } from './totals.ts';
import { type Area, areaSize, isCell, isError, Lambda, Matrix, NA, NUM, Reference, type Result, VALUE, type Value } from './values.ts';

// Branch functions may return a reference unchanged. In legacy Excel formulas, their
// conditions still intersect ranges even inside functions such as SUMPRODUCT.
export const BRANCHES = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'CHOOSE', 'SWITCH']);

// Where a formula is calculated.
export interface At {
  readonly book: Book;
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  readonly array: boolean;                 // it is an array formula, or one that spills
  readonly fixed?: Area | undefined;       // output of a fixed array formula, for ROW() and COLUMN()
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
  evaluate(text: string, at: At, base?: { readonly row: number; readonly column: number }): Result; // a formula in a string, seen from `base`
  suppose(target: { readonly sheet: number; readonly row: number; readonly column: number }, inputs: readonly Area[], values: readonly Value[], at: At): Value; // what a cell would show with these values in others
  sheetIndex(name: string): number | undefined;
  formulaAt(sheet: number, row: number, column: number, as?: 'displayed'): string | undefined;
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
  readonly whole?: boolean;                // goes through all values of an array by itself
  readonly each?: boolean;                 // takes a range as it is, but is called for each value of an array
  readonly skipsReferences?: boolean;     // an array of references counts as nonnumeric, but its errors still matter
  readonly refusesRanges?: boolean;        // in Excel a range of several cells is an error for it
  readonly place?: boolean;                // only where a cell is matters, not what is in it: ROW(A1) does not wait for A1
}
export type Lazy = () => Result;

// What `make` finds out about a range, if it is asked about it more than once: not yet the first time.
export function onceAgain<T>(at: At, area: Area, what: string, make: () => T): T | undefined {
  const uses = at.book.remember(area, `${what}?`, () => ({ count: 0 }));
  return ++uses.count < 2 ? undefined : at.book.remember(area, what, make);
}
const LARGE = 64;                          // cells from which on that is worth it

// ---- the kinds of arguments ----

const single = (result: Result): Value =>
  (result instanceof Matrix ? result.at(0, 0) : result instanceof Lambda || result instanceof Reference ? VALUE : result ?? null);

export const number: Param<number> = { takes: 'value', convert: (result, at) => toNumber(single(result), at.book.date1904) };
const roundedInteger = (round: (value: number) => number): Param<number> => ({
  takes: 'value',
  convert: (result, at) => {
    const value = toNumber(single(result), at.book.date1904);
    return typeof value === 'number' ? round(value) : value;
  },
});
export const integer = roundedInteger(Math.trunc);
// Dates and counts round down. A fraction just below zero still falls outside the allowed range.
export const floored = roundedInteger(Math.floor);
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
// The same, with operators inside of it working on arrays.
export const rawArray: Param<Result> = { ...raw, takes: 'array' };
export const reference: Param<Reference> = {
  takes: 'range',
  convert: (result) => (result instanceof Reference ? result : isError(result) ? result : VALUE),
};
// Cached sheets of a linked workbook follow the local sheets. Their values
// and coordinates are available, but some Excel functions require a live range.
export const closedBook = (area: Area, { book }: At): boolean =>
  area.sheet >= book.workbook.sheets.length && book.workbook.dialect !== 'opendocument';

export const liveReference: Param<Reference> = {
  ...reference,
  convert: (result, at) => at.book.workbook.externals?.length && result instanceof Reference && result.areas.some((area) => closedBook(area, at)) ? VALUE : reference.convert(result, at),
};
export const lambda: Param<Lambda> = {
  takes: 'range',
  convert: (result) => (result instanceof Lambda ? result : isError(result) ? result : VALUE),
};
export const lazy: Param<Lazy> = { takes: 'lazy', convert: () => VALUE };

// Every number in a range or an array, whatever else is there. Given on its own, text and logical values count too.
export const numbers: Param<number[]> = {
  takes: 'range',
  whole: true,
  convert: (result, at) => {
    const list: number[] = [];
    return eachNumber(result, at, (value) => void list.push(value)) ?? list;
  },
};
// What functions find out about all numbers of an argument. Often a whole column of formulas asks for the same range.
const known = <T>(what: string, find: (result: Result, at: At) => T | CellError): Param<T> => ({
  takes: 'range',
  whole: true,
  convert: (result, at) => {
    const area = result instanceof Reference && result.areas.length === 1 ? result.areas[0]! : undefined;
    return (area && areaSize(area) > LARGE ? onceAgain(at, area, what, () => find(result, at)) : undefined) ?? find(result, at);
  },
});
export const sortedNumbers: Param<readonly number[]> = known('sorted', (result, at) => {
  const list = numbers.convert(result, at);
  return isError(list) ? list : ascending(list);
});
export type { Totals } from './totals.ts';
const ordinaryTotals: Param<Totals> = known('totals', (result, at) => {
  let count = 0, sum = 0, last = 0, least = Infinity, greatest = -Infinity;
  const failure = eachNumber(result, at, (value) => {
    count++;
    sum += value;
    last = value;
    if (value < least) least = value;
    if (value > greatest) greatest = value;
  });
  return failure ?? { count, sum, last, least, greatest };
});
export const totals: Param<Totals> = {
  ...ordinaryTotals,
  convert: (result, at) => {
    const area = result instanceof Reference && result.areas.length === 1 ? result.areas[0] : undefined;
    return area && longColumn(at.book, area) ? columnTotals(at.book, area) : ordinaryTotals.convert(result, at);
  },
};
// Those of a matrix row by row, for functions to which the order matters.
export const arrayNumbers: Param<number[]> = {
  takes: 'array',
  whole: true,
  convert: (result, at) => numbers.convert(result instanceof Reference && result.areas.some((area) => area.left < area.right)
    ? Matrix.column(result.areas.flatMap((area) => at.book.matrix(area).values)) : result, at),
};
// The same, but text and truth values said right there are left out as they are in cells.
export const list: Param<number[]> = {
  ...arrayNumbers,
  convert: (result, at) => (result === undefined ? VALUE : typeof result === 'string' || typeof result === 'boolean' ? [] : arrayNumbers.convert(result, at)),
};
// In ranges text is 0 and TRUE is 1. In arrays only AVERAGEA counts text and none count truth values.
export const numbersA = (countArrayText = false): Param<number[]> => ({
  takes: 'range',
  whole: true,
  convert: (result, at) => {
    if (!(result instanceof Reference) && !(countArrayText && result instanceof Matrix)) return numbers.convert(result, at);
    const list: number[] = [];
    let failure: CellError | undefined;
    eachValue(result, at, (value) => {
      if (isError(value)) failure ??= value;
      else if (typeof value !== 'boolean' || result instanceof Reference) list.push(typeof value === 'number' ? value : value === true ? 1 : 0);
    });
    return failure ?? list;
  },
});

export const optional = <T>(param: Param<T>): Param<T | undefined> => ({ ...param, optional: true });
export const omittable = <T>(param: Param<T>): Param<T | undefined> => ({ ...param, optional: true, emptyIsAbsent: true });

// Of a range only its first cell counts, where others take the one beside the formula or are calculated for each. An array
// is gone through as anywhere.
export const firstCell = <T>(param: Param<T>): Param<T> => ({
  ...param,
  takes: 'range',
  each: true,
  convert: (result, at) => {
    const area = result instanceof Reference ? result.areas[0] : undefined;
    return param.convert(area ? at.book.read(area.sheet, area.top, area.left) : result, at);
  },
});
export const noLogical = <T>(param: Param<T>): Param<T> =>
  ({ ...param, convert: (result, at) => (typeof single(result) === 'boolean' ? VALUE : param.convert(result, at)) });

// What cannot be left out by a comma alone.
export const present = <T>(param: Param<T>): Param<T> => ({ ...param, convert: (result, at) => (result === undefined ? VALUE : param.convert(result, at)) });

// Where a list is asked for, a single cell that is empty is #VALUE!. Among others it is left out.
export const severalCells: Param<Matrix> = {
  ...present(matrix),
  skipsReferences: true,
  convert: (result, at) => {
    const values = result === undefined ? VALUE : toMatrix(result, at);
    return !isError(values) && values.size === 1 && values.at(0, 0) === null ? VALUE : values;
  },
};

// Coefficients in SERIESSUM and rates in FVSCHEDULE. Text in a single cell is read as a number.
// In an array or a range of several cells only numbers and blanks are allowed.
export const factors: Param<number[]> = {
  ...arrayNumbers,
  convert: (result, at) => {
    const values = dereference(result, at);
    if (!(values instanceof Matrix)) return typeof values === 'boolean' ? VALUE : numbers.convert(values, at);
    const list: number[] = [];
    let failure: CellError | undefined;
    eachValue(values, at, (value) => {
      if (typeof value === 'number') list.push(value);
      else if (value !== null) failure ??= isError(value) ? value : VALUE;
    });
    return failure ?? list;
  },
};

// Functions that came with the Analysis ToolPak want numbers: a logical value is none, and leaving something out is #N/A
// unless it need not be there. They reject a reference to several cells even in an array formula. A computed array
// such as +A1:A3 still gives a result for each value.
export const strict = <T>(param: Param<T>): Param<T> => {
  if (param.convert === logical.convert || param.emptyIsAbsent) return param;
  const { convert } = noLogical(param);
  return { ...param, ...(param.optional && param.emptyIsAbsent === undefined && { emptyIsAbsent: true }), convert: (result, at) => (result === undefined ? NA : convert(result, at)) };
};
const refusing = <T>(param: Param<T>): Param<T> => (param.takes === 'value' ? { refusesRanges: true, ...param } : param);
export const refusingAll = (functions: Functions): Functions => Object.fromEntries(Object.entries(functions).map(([name, definition]) =>
  [name, { ...definition, params: definition.params.map(refusing) }]));
export const toolPak = (functions: Functions): Functions => Object.fromEntries(Object.entries(functions).map(([name, { params, rest, ...definition }]) => [name, {
  ...definition, inOrder: true, params: params.map((param) => refusing(strict(param))),
  ...(rest && { rest: rest.map((param) => ({ ...refusing(strict(param)), emptyIsAbsent: true })) }),
}]));

export function toMatrix(result: Result, at: At): Matrix | CellError {
  if (result instanceof Matrix) return result;
  if (result instanceof Reference) return result.areas.length === 1 ? at.book.matrix(result.areas[0]!) : VALUE;
  if (result instanceof Lambda) return VALUE;
  return isError(result) ? result : new Matrix(1, 1, [result ?? null]);
}

// What a function says of each cell of a range, or in a formula that is not for arrays of the first.
export function forCells(at: At, { top, left, bottom, right }: Area, of: (row: number, column: number) => Value): Value | Matrix {
  if (!at.array || (top === bottom && left === right)) return of(top, left);
  return Matrix.build(bottom - top + 1, right - left + 1, (row, column) => of(top + row, left + column));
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

function eachNumber(result: Result, at: At, visit: (value: number) => void): CellError | undefined {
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

export const paramAt = <P>({ params, rest }: Signature<P>, index: number): P => params[index] ?? rest![(index - params.length) % rest!.length]!;

export interface Signature<P> {
  readonly params: readonly P[];
  readonly rest?: readonly P[];           // any number more of these, taking turns; once at least, unless they are optional
}

export interface Definition extends Signature<Param<unknown>> {
  readonly run: (...args: never[]) => Result;
  readonly wantsAt?: boolean;              // `run` gets where it is as its first argument
  readonly volatile?: boolean;             // its result may change though nothing it was given did
  readonly inOrder?: boolean;              // of several errors the first counts, also if it is in a range and a later one is not
  readonly places?: boolean;               // called for each value of an array it gives as many references, where others give values
  readonly position?: boolean;             // it depends on where rows and columns are, or on whether they are hidden
  // What it reads beside what it is given, by the places in each of its arguments.
  readonly reaches?: (args: readonly (readonly Area[])[], workbook: Workbook) => readonly Area[];
}
export type Functions = Readonly<Record<string, Definition>>;
type Options = Pick<Definition, 'volatile' | 'places' | 'position' | 'reaches'>;

type AnyParams = readonly Param<unknown>[];
type Values<P extends AnyParams> = { -readonly [K in keyof P]: P[K] extends Param<infer T> ? T : never };

export const fn = <const P extends AnyParams>(params: P, run: (...args: Values<P>) => Result, options?: Options): Definition =>
  ({ params, run: run as Definition['run'], ...options });

// One that needs to know where it is, or to read cells.
export const fnAt = <const P extends AnyParams>(params: P, run: (at: At, ...args: Values<P>) => Result, options?: Options): Definition =>
  ({ params, run: run as unknown as Definition['run'], wantsAt: true, ...options });

// One that takes any number of its last argument.
export const variadic = <const P extends AnyParams, T>(params: P, rest: Param<T> | readonly Param<T>[], run: (...args: [...Values<P>, ...T[]]) => Result, options?: Options): Definition =>
  ({ params, rest: [rest].flat() as Param<T>[], run: run as unknown as Definition['run'], ...options });
export const variadicAt = <const P extends AnyParams, T>(params: P, rest: Param<T> | readonly Param<T>[], run: (at: At, ...args: [...Values<P>, ...T[]]) => Result, options?: Options): Definition =>
  ({ params, rest: [rest].flat() as Param<T>[], run: run as unknown as Definition['run'], wantsAt: true, ...options });

// Up to the last that has to be there: the first of REDUCE can only be left empty.
export const fewestArguments = ({ params, rest = [] }: Definition): number => [...params, ...rest].findLastIndex((param) => !param.optional) + 1;
export const mostArguments = (definition: Definition): number => (definition.rest ? 255 : definition.params.length);

// Numbers that are none, or too large, are an error.
export const settle = (result: Result): Result => (typeof result === 'number' && !Number.isFinite(result) ? NUM : result === 0 ? 0 : result);
