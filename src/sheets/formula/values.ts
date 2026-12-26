// What formulas compute with: single values, matrices of them, references to cells, and functions made by LAMBDA.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { CellError, ErrorCode, Scalar } from '../model.ts';

export type Value = Scalar | null;                       // null: an empty cell
export type Result = Value | Matrix | Reference | Lambda | undefined; // undefined: an argument that was left out

const errors = new Map<ErrorCode, CellError>();
export function error(code: ErrorCode): CellError {
  let result = errors.get(code);
  if (!result) errors.set(code, (result = Object.freeze({ error: code })));
  return result;
}
export const NULL = error('#NULL!'), DIV0 = error('#DIV/0!'), VALUE = error('#VALUE!'), REF = error('#REF!'), NAME = error('#NAME?'),
  NUM = error('#NUM!'), NA = error('#N/A'), SPILL = error('#SPILL!'), CALC = error('#CALC!'), BLOCKED = error('#BLOCKED!');

// As ERROR.TYPE counts them; 0 for one that it does not know.
const NUMBERED = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CONNECT!', '#BLOCKED!', '#UNKNOWN!', '#FIELD!', '#CALC!'];
export const errorNumber = ({ error }: CellError): number => NUMBERED.indexOf(error) + 1;

export const isError = (value: unknown): value is CellError => typeof value === 'object' && value !== null && 'error' in value;

const MOST_STORED = 200_000;

// Room for the values of an array.
const MOST_COMPUTED = 2 ** 23, MOST_READ = 2 ** 25;
export function roomFor<T = Value>(rows: number, columns: number, areRead = false): T[] {
  if (rows * columns > (areRead ? MOST_READ : MOST_COMPUTED)) throw new RangeError('This array is too large.');
  return new Array<T>(rows * columns);
}

// Too deep a recursion, or too large an array. Firefox has an error of its own for the first.
export const isTooMuch = (problem: unknown): boolean => problem instanceof RangeError || (problem instanceof Error && problem.name === 'InternalError');

// A table of values. It may be far larger than what is in it: `A:A` has a million rows, of which `height` are stored and
// the others all hold `rest`. Computing with one keeps it that way.
export class Matrix {
  readonly rows: number;
  readonly columns: number;
  readonly values: readonly Value[];                     // row by row
  readonly height: number;                               // the rows and columns that `values` has
  readonly width: number;
  readonly rest: Value;

  constructor(rows: number, columns: number, values: readonly Value[], height = rows, width = columns, rest: Value = null) {
    this.rows = rows;
    this.columns = columns;
    this.values = values;
    this.height = height;
    this.width = width;
    this.rest = rest;
  }

  static from(rows: readonly (readonly Value[])[], padding: Value = NA): Matrix {
    const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
    return Matrix.build(rows.length, columns, (row, column) => {
      const values = rows[row]!;
      return column < values.length ? values[column]! : padding;
    });
  }
  static build(rows: number, columns: number, value: (row: number, column: number) => Value): Matrix {
    const values = roomFor(rows, columns);
    for (let row = 0, i = 0; i < values.length; row++) for (let column = 0; column < columns; column++) values[i++] = value(row, column);
    return new Matrix(rows, columns, values);
  }
  static column(values: readonly Value[]): Matrix {
    return new Matrix(values.length, 1, values);
  }
  static row(values: readonly Value[]): Matrix {
    return new Matrix(1, values.length, values);
  }

  get size(): number {
    return this.rows * this.columns;
  }

  at(row: number, column: number): Value {
    return row < this.height && column < this.width ? this.values[row * this.width + column]! : this.rest;
  }

  // As `at`, but a single row or column stands for any number of them, and there is nothing beyond.
  spread(row: number, column: number): Value {
    if (this.rows === 1) row = 0;
    if (this.columns === 1) column = 0;
    return row < this.rows && column < this.columns ? this.at(row, column) : NA;
  }

  map(change: (value: Value) => Value): Matrix {
    return new Matrix(this.rows, this.columns, this.values.map(change), this.height, this.width, this.isFull ? null : change(this.rest));
  }

  get isFull(): boolean {
    return this.height === this.rows && this.width === this.columns;
  }

  transposed(): Matrix {
    const values = new Array<Value>(this.values.length);
    for (let row = 0; row < this.height; row++) {
      for (let column = 0; column < this.width; column++) values[column * this.height + row] = this.values[row * this.width + column]!;
    }
    return new Matrix(this.columns, this.rows, values, this.width, this.height, this.rest);
  }

  row(index: number): Value[] {
    return Array.from({ length: this.columns }, (_, column) => this.at(index, column));
  }
  column(index: number): Value[] {
    return Array.from({ length: this.rows }, (_, row) => this.at(row, index));
  }
  toRows(): Value[][] {
    return Array.from({ length: this.rows }, (_, row) => this.row(row));
  }

  // The same without what is only `rest` at its end. How much of that is stored says nothing: it is up to what else is in the sheet.
  trimmed(): Matrix {
    if (this.isFull) return this;
    let height = 1, width = 1;
    for (const [i, value] of this.values.entries()) {
      if (value === this.rest) continue;
      height = Math.floor(i / this.width) + 1;
      width = Math.max(width, i % this.width + 1);
    }
    return this.#part(height, width);
  }
  // The same with all its values stored, for functions that look at every one. Of whole columns only what is in use: nobody
  // wants the other million.
  stored(): Matrix {
    const { rows, columns } = this;
    if (this.isFull) return this;
    if (this.size <= MOST_STORED) return this.#part(rows, columns);
    const { rows: height, columns: width } = this.trimmed();
    if (rows >= columns && height * columns <= MOST_COMPUTED) return this.#part(height, columns);
    return rows * width <= MOST_COMPUTED ? this.#part(rows, width) : this.#part(height, width);
  }
  #part(rows: number, columns: number): Matrix {
    return rows === this.height && columns === this.width ? new Matrix(rows, columns, this.values)
      : Matrix.build(rows, columns, (row, column) => this.at(row, column));
  }
}

// Lays matrices over each other and computes something for each place. Single rows, columns and values repeat; where a matrix
// has no more, there is #N/A. All places beyond `height` and `width` have `rest`.
export function overlay<T>(matrices: readonly Matrix[], compute: (row: number, column: number) => T): Pick<Matrix, 'rows' | 'columns' | 'height' | 'width'> & { readonly items: readonly T[]; readonly rest: T | undefined } {
  let rows = 1, columns = 1, height = 1, width = 1;
  for (const matrix of matrices) {
    rows = Math.max(rows, matrix.rows);
    columns = Math.max(columns, matrix.columns);
    height = Math.max(height, matrix.height);
    width = Math.max(width, matrix.width);
  }
  // Beyond what is stored not all is the same if one of them ends earlier, or if a single row or column repeats there. The
  // latter is common with headings and whole columns, `(A:A="x")*(B1:D1="y")`, and nobody wants that million.
  const endsEarlier = (matrix: Matrix): boolean => (matrix.rows !== 1 && matrix.rows !== rows) || (matrix.columns !== 1 && matrix.columns !== columns);
  const repeats = (matrix: Matrix): boolean => (matrix.rows === 1 && matrix.columns > 1 && rows > 1) || (matrix.columns === 1 && matrix.rows > 1 && columns > 1);
  if (matrices.some(endsEarlier) || (rows * columns <= MOST_STORED && matrices.some(repeats))) [height, width] = [rows, columns];
  const items = roomFor<T>(height, width);
  for (let row = 0, i = 0; row < height; row++) {
    // A row where no matrix has anything of its own, and none ends, is as the one before.
    const isSame = row > 0 && matrices.every((matrix) => matrix.rows === 1 || (row > matrix.height && row !== matrix.rows));
    for (let column = 0; column < width; column++, i++) items[i] = isSame ? items[i - width]! : compute(row, column);
  }
  return { rows, columns, height, width, items, rest: height === rows && width === columns ? undefined : compute(rows - 1, columns - 1) };
}

// Combines matrices value by value.
export function zip(matrices: readonly Matrix[], combine: (values: Value[]) => Value): Matrix {
  const operands = new Array<Value>(matrices.length);
  const { rows, columns, height, width, items, rest = null } = overlay(matrices, (row, column) => {
    for (let m = 0; m < matrices.length; m++) operands[m] = matrices[m]!.spread(row, column);
    return combine(operands);
  });
  return new Matrix(rows, columns, items, height, width, rest);
}

// Visits what stands at the same place in two matrices, as far as there is something in either. If they have the same size
// but not the same shape, the places are counted row by row.
export function eachPair(a: Matrix, b: Matrix, visit: (x: Value, y: Value) => void): void {
  if (a.rows === b.rows && a.columns === b.columns) {
    const height = Math.max(a.height, b.height), width = Math.max(a.width, b.width);
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) visit(a.at(row, column), b.at(row, column));
    return;
  }
  const count = Math.min(a.size, b.size, Math.max(a.height * a.columns, b.height * b.columns));
  for (let i = 0; i < count; i++) visit(a.at(Math.floor(i / a.columns), i % a.columns), b.at(Math.floor(i / b.columns), i % b.columns));
}

export interface Area {
  readonly sheet: number;                  // position in the workbook, or beyond its sheets for one of another workbook
  readonly top: number;
  readonly left: number;
  readonly bottom: number;                 // inclusive, as `right`
  readonly right: number;
}

export const isCell = (area: Area): boolean => area.top === area.bottom && area.left === area.right;
export const areaSize = (area: Area): number => heightOf(area) * widthOf(area);
export const heightOf = (area: Area): number => area.bottom - area.top + 1;
export const widthOf = (area: Area): number => area.right - area.left + 1;
// Functions read on from a range that is smaller than the one it belongs to: the range they read then.
export const beyond = ({ sheet, top, left, bottom, right }: Area, height: number, width: number): Area[] => {
  const area = { sheet, top, left, bottom: Math.min(MAX_ROWS, top + height) - 1, right: Math.min(MAX_COLUMNS, left + width) - 1 };
  return area.bottom > bottom || area.right > right ? [area] : [];
};
export const contains = (area: Area, sheet: number, row: number, column: number): boolean =>
  area.sheet === sheet && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
export function intersect(a: Area, b: Area): Area | undefined {
  if (a.sheet !== b.sheet) return undefined;
  const top = Math.max(a.top, b.top), left = Math.max(a.left, b.left), bottom = Math.min(a.bottom, b.bottom), right = Math.min(a.right, b.right);
  return top <= bottom && left <= right ? { sheet: a.sheet, top, left, bottom, right } : undefined;
}
export const span = (a: Area, b: Area): Area => ({
  sheet: a.sheet,
  top: Math.min(a.top, b.top),
  left: Math.min(a.left, b.left),
  bottom: Math.max(a.bottom, b.bottom),
  right: Math.max(a.right, b.right),
});

// Cells, not yet read. More than one area comes from unions and 3D references.
export class Reference {
  readonly areas: readonly Area[];
  constructor(areas: readonly Area[]) {
    this.areas = areas;
  }
}

// It takes from `fewest` to `most` arguments.
// Of the errors that a function is given, one that is there by itself counts before those in ranges and arrays, wherever it is:
// SUM(A1:A3,1/0) is #DIV/0! also if A1 is #N/A.
export const hasCells = (result: Result): result is Reference | Matrix => result instanceof Reference || result instanceof Matrix;

export class Lambda {
  readonly fewest: number;
  readonly most: number;
  readonly #run: (args: readonly Result[]) => Result;
  constructor(fewest: number, most: number, run: (args: readonly Result[]) => Result) {
    this.fewest = fewest;
    this.most = most;
    this.#run = run;
  }
  call(args: readonly Result[]): Result {
    return args.length < this.fewest || args.length > this.most ? VALUE : this.#run(args);
  }
}
