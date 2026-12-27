// Functions that take arrays apart and put them together. Their results spill.
import type { CellError } from '../../model.ts';
import { compare, keyText, toLogical } from '../coerce.ts';
import { any, type Functions, fn, fnAt, integer, logical, matrix, omittable, optional, present, raw, toMatrix, values, variadic, variadicAt } from '../signature.ts';
import { CALC, errorNumber, isError, Matrix, NA, NUM, Reference, roomFor, VALUE, type Value, zip } from '../values.ts';

// Numbers, then text, FALSE, TRUE, errors by their numbers, and empty cells last, whichever way it goes.
const rankOf = (value: Value): number => (value === null ? 3 : isError(value) ? 2 : 1);
export function compareForSort(a: Value, b: Value, descending: boolean): number {
  const rank = rankOf(a) - rankOf(b);
  if (rank) return descending && a !== null && b !== null ? -rank : rank;
  const order = isError(a) && isError(b) ? errorNumber(a) - errorNumber(b) : a === null ? 0 : compare(a, b);
  return descending ? -order : order;
}

// The rows of a matrix in the given order.
const pickRows = (values: Matrix, rows: readonly number[]): Matrix => Matrix.build(rows.length, values.columns, (row, column) => values.at(rows[row]!, column));

function sortedRows(values: Matrix, keys: readonly { readonly at: (row: number) => Value; readonly descending: boolean }[]): Matrix {
  const order = Array.from({ length: values.rows }, (_, row) => row).sort((a, b) => {
    for (const { at, descending } of keys) {
      const result = compareForSort(at(a), at(b), descending);
      if (result) return result;
    }
    return a - b;
  });
  return pickRows(values, order);
}

const turned = (values: Matrix, turn: boolean): Matrix => (turn ? values.transposed() : values);

function unique(data: Matrix, direction: Value | Matrix = false, single: Value | Matrix = false): Matrix | CellError {
  if (direction instanceof Matrix || single instanceof Matrix) {
    // With an array of flags Excel uses the source only at the first valid pair, leaving zero at later pairs.
    const asMatrix = (value: Value | Matrix): Matrix => value instanceof Matrix ? value : Matrix.row([value]);
    let used = false;
    return zip([asMatrix(direction), asMatrix(single)], ([a, b]) => {
      const byColumn = toLogical(a!), once = toLogical(b!);
      if (isError(byColumn)) return byColumn;
      if (isError(once)) return once;
      if (used) return 0;
      used = true;
      const result = unique(data, byColumn, once);
      return isError(result) ? result : result.at(0, 0);
    });
  }
  const byColumn = toLogical(direction), once = toLogical(single);
  if (isError(byColumn)) return byColumn;
  if (isError(once)) return once;
  const source = turned(data, byColumn);
  const seen = new Map<string, { row: number; count: number }>();
  for (let row = 0; row < Math.min(source.rows, source.height + 2); row++) { // of the empty rows behind, two say as much as all
    const key = source.row(row).map(keyText).join('\0');
    const known = seen.get(key);
    if (known) known.count++;
    else seen.set(key, { row, count: 1 });
  }
  const rows = [...seen.values()].filter(({ count }) => !once || count === 1).map(({ row }) => row);
  return rows.length ? turned(pickRows(source, rows), byColumn) : CALC;
}

// The numbers of rows or columns. Beyond what is stored one is enough to see that it is none.
const indexesOf = (list: Matrix): readonly Value[] => (list.isFull ? list.values : [...list.values, list.rest]);

function choice(values: Matrix, lists: readonly Matrix[]): Matrix | CellError {
  const rows: number[] = [];
  for (const list of lists) {
    for (const value of indexesOf(list)) {
      const index = Math.trunc(Number(value));
      if (!index || Math.abs(index) > values.rows) return VALUE;
      rows.push(index > 0 ? index - 1 : values.rows + index);
    }
  }
  return pickRows(values, rows);
}

function cut(values: Matrix, rows: number | undefined, columns: number | undefined, keep: boolean): Matrix | CellError {
  const range = (size: number, count: number | undefined): readonly [number, number] => {
    if (count === undefined) return [0, size];
    const size1 = Math.min(size, Math.abs(count));
    return keep ? (count >= 0 ? [0, size1] : [size - size1, size]) : count >= 0 ? [size1, size] : [0, size - size1];
  };
  const [top, bottom] = range(values.rows, rows), [left, right] = range(values.columns, columns);
  return bottom <= top || right <= left ? CALC : Matrix.build(bottom - top, right - left, (row, column) => values.at(top + row, left + column));
}

function stack(matrices: readonly Matrix[]): Matrix {
  const columns = Math.max(...matrices.map((one) => one.columns)), values = roomFor(matrices.reduce((rows, one) => rows + one.rows, 0), columns).fill(NA);
  let at = 0;
  for (const one of matrices) for (let row = 0; row < one.rows; row++, at += columns) for (let column = 0; column < one.columns; column++) values[at + column] = one.at(row, column);
  return new Matrix(at / columns, columns, values);
}

const list = (byColumn: boolean) => fn([matrix, omittable(integer), omittable(logical)], (values, ignore = 0, down = false) => {
  if (ignore < 0 || ignore > 3) return VALUE;
  const all = turned(values.stored(), down).values.filter((value) => !((ignore & 1 && value === null) || (ignore & 2 && isError(value))));
  return !all.length ? CALC : byColumn ? Matrix.column(all) : Matrix.row(all);
});
const wrapped = (byRow: boolean) => fn([matrix, integer, omittable(any)], (values, count, padding = { error: '#N/A' }) => {
  if (values.rows > 1 && values.columns > 1) return VALUE;
  if (count < 1) return NUM;
  const { values: all } = values.stored();
  const lines = Matrix.build(Math.ceil(all.length / count), count, (row, column) => (row * count + column < all.length ? all[row * count + column]! : padding));
  return turned(lines, !byRow);
});

// TAKE(array,,columns) leaves the row argument empty, but TAKE(array) has too few arguments.
const rowCount = { ...omittable(integer), optional: false };

export const functions: Functions = {
  FILTER: fn([present(matrix), present(matrix), omittable({ ...matrix, errors: true })], (values, include, otherwise) => {
    const byColumn = include.rows === 1 && include.columns === values.columns && !(include.columns === 1 && values.rows === 1);
    if (!byColumn && !(include.columns === 1 && include.rows === values.rows)) return VALUE;
    const source = turned(values, byColumn), tests = byColumn ? include.transposed() : include;
    const rows: number[] = [];
    for (let row = 0; row < tests.rows; row++) {
      if (row >= tests.height && toLogical(tests.rest) === false) break;
      const truth = toLogical(tests.at(row, 0));
      if (typeof truth !== 'boolean') return truth;
      if (truth) rows.push(row);
    }
    if (!rows.length) return otherwise === undefined ? CALC : otherwise instanceof Matrix && otherwise.size === 1 ? otherwise.at(0, 0) : otherwise;
    return turned(pickRows(source, rows), byColumn);
  }),
  SORT: fn([matrix, omittable(matrix), omittable(matrix), omittable(logical)], (values, by = Matrix.row([1]), orders = Matrix.row([1]), byColumn = false) => {
    const source = turned(values.stored(), byColumn);
    // Excel takes a row or a column of keys. One order applies to every key, otherwise
    // each key needs its own order. Even repeated keys count towards the width.
    if (by.size > source.columns || (by.rows > 1 && by.columns > 1) || (orders.rows > 1 && orders.columns > 1) ||
        (orders.size !== 1 && orders.size !== by.size)) return VALUE;
    const [indexes, ways] = [indexesOf(by), indexesOf(orders)];
    const keys = indexes.map((value, i) => ({ index: Math.trunc(Number(value)) - 1, order: Number(ways[orders.size === 1 ? 0 : i]) }));
    if (keys.some(({ index, order }) => !(index >= 0 && index < source.columns) || Math.abs(order) !== 1)) return VALUE;
    return turned(sortedRows(source, keys.map(({ index, order }) => ({ at: (row) => source.at(row, index), descending: order < 0 }))), byColumn);
  }),
  SORTBY: variadicAt([matrix, matrix], optional(raw), (at, values, first, ...rest) => {
    const byColumn = first.rows === 1 && first.columns > 1;
    const source = turned(values.stored(), byColumn), count = byColumn ? values.columns : values.rows;
    const keys: { at: (row: number) => Value; descending: boolean }[] = [];
    const args = [first, ...rest];
    for (let i = 0; i < args.length; i += 2) {
      const line = toMatrix(args[i], at), order = toMatrix(args[i + 1] ?? 1, at);
      if (isError(line)) return line;
      if (isError(order)) return order;
      if ((line.size !== count && line.size !== 1) || (line.rows > 1 && line.columns > 1) || Math.abs(Number(order.at(0, 0))) !== 1) return VALUE;
      if (line.size > 1) keys.push({ at: (row) => (line.rows === 1 ? line.at(0, row) : line.at(row, 0)), descending: Number(order.at(0, 0)) < 0 });
    }
    return turned(sortedRows(source, keys), byColumn);
  }),
  UNIQUE: fn([matrix, omittable(values), omittable(values)], unique),

  TAKE: fn([matrix, rowCount, omittable(integer)], (values, rows, columns) => (rows === 0 || columns === 0 ? CALC : cut(values, rows, columns, true))),
  DROP: fn([matrix, rowCount, omittable(integer)], (values, rows, columns) => cut(values, rows, columns, false)),
  EXPAND: fn([matrix, omittable(integer), omittable(integer), omittable(any)], (values, rows = values.rows, columns = values.columns, padding = { error: '#N/A' }) =>
    (rows < values.rows || columns < values.columns ? VALUE
      : Matrix.build(rows, columns, (row, column) => (row < values.rows && column < values.columns ? values.at(row, column) : padding)))),
  CHOOSEROWS: variadic([matrix], matrix, (values, ...lists) => choice(values, lists)),
  CHOOSECOLS: variadic([matrix], matrix, (values, ...lists) => {
    const result = choice(values.transposed(), lists);
    return isError(result) ? result : result.transposed();
  }),
  VSTACK: variadic([], matrix, (...matrices) => stack(matrices)),
  HSTACK: variadic([], matrix, (...matrices) => stack(matrices.map((one) => one.transposed())).transposed()),
  TOCOL: list(true),
  TOROW: list(false),
  WRAPROWS: wrapped(true),
  WRAPCOLS: wrapped(false),
  TRIMRANGE: fnAt([raw, omittable(integer), omittable(integer)], (at, source, rows = 3, columns = 3) => {
    const values = toMatrix(source, at);
    if (isError(values)) return values;
    let top = values.height, bottom = -1, left = values.width, right = -1;
    for (let row = 0; row < values.height; row++) {
      for (let column = 0; column < values.width; column++) {
        if (values.at(row, column) === null) continue;
        [top, bottom, left, right] = [Math.min(top, row), Math.max(bottom, row), Math.min(left, column), Math.max(right, column)];
      }
    }
    if (bottom < 0) return { error: '#REF!' };
    if (!(rows & 1)) top = 0;
    if (!(rows & 2)) bottom = values.rows - 1;
    if (!(columns & 1)) left = 0;
    if (!(columns & 2)) right = values.columns - 1;
    if (source instanceof Reference) {
      const area = source.areas[0]!;
      return new Reference([{ sheet: area.sheet, top: area.top + top, bottom: area.top + bottom, left: area.left + left, right: area.left + right }]);
    }
    return Matrix.build(bottom - top + 1, right - left + 1, (row, column) => values.at(top + row, left + column));
  }),
};
