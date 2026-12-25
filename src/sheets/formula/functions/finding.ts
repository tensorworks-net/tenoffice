// Finds a value in a row or column, for MATCH, VLOOKUP, XLOOKUP and the others.
import type { CellError } from '../../model.ts';
import { compare, round15, sameText } from '../coerce.ts';
import { type At, onceAgain } from '../signature.ts';
import { type Area, isError, Lambda, Matrix, Reference, type Result, VALUE, type Value } from '../values.ts';
import { hasWildcards, wildcards } from './criteria.ts';

// A range or an array to look in, without reading more of it than is looked at.
export interface Table {
  readonly rows: number;
  readonly columns: number;
  readonly height: number;                 // beyond these it is empty
  readonly width: number;
  readonly area?: Area;
  at(row: number, column: number): Value;
}

export function tableOf(result: Result, at: At): Table | CellError {
  if (result instanceof Matrix) return result;
  if (!(result instanceof Reference)) return result instanceof Lambda ? VALUE : isError(result) ? result : new Matrix(1, 1, [result ?? null]);
  const [area] = result.areas;
  if (!area || result.areas.length > 1) return VALUE;
  const values = at.book.sheets[area.sheet];
  const rows = area.bottom - area.top + 1, columns = area.right - area.left + 1;
  return {
    rows, columns, area,
    height: Math.min(rows, Math.max(0, (values?.rows ?? 0) - area.top)), width: Math.min(columns, Math.max(0, (values?.columns ?? 0) - area.left)),
    at: (row, column) => at.book.read(area.sheet, area.top + row, area.left + column),
  };
}

// One row or column of a table.
export interface Line {
  readonly length: number;
  readonly filled: number;                 // beyond these it is empty
  readonly area?: Area;
  at(index: number): Value;
}
export function lineOf(table: Table, down: boolean, index = 0): Line {
  const { area } = table;
  if (down) {
    return {
      length: table.rows, filled: table.height, at: (row) => table.at(row, index),
      ...(area && { area: { ...area, left: area.left + index, right: area.left + index } }),
    };
  }
  return {
    length: table.columns, filled: table.width, at: (column) => table.at(index, column),
    ...(area && { area: { ...area, top: area.top + index, bottom: area.top + index } }),
  };
}

const keyOf = (value: Value): string | number | boolean | undefined =>
  (typeof value === 'string' ? value.toLowerCase() : typeof value === 'number' ? round15(value) : typeof value === 'boolean' ? value : undefined);

const sameKind = (a: Value, b: Value): boolean => typeof a === typeof b && a !== null && b !== null && !isError(a);

// The first place of a value, or -1. Asked again, a range has an index of its values.
export function findExact(line: Line, wanted: Value, at: At, options: { readonly wild?: boolean; readonly last?: boolean } = {}): number {
  if (wanted !== null) return findValue(line, wanted, at, options);
  const zero = findValue(line, 0, at, options); // an empty cell is found as 0, or else as another empty cell
  return zero >= 0 ? zero : findNothing(line, options.last);
}

// The first empty cell, or the last.
export function findNothing(line: Line, last = false): number {
  if (last && line.filled < line.length) return line.length - 1;
  const place = scan(line, (other) => other === null, last);
  return place < 0 && line.filled < line.length ? line.filled : place;
}

function findValue(line: Line, value: Value, at: At, { wild = true, last = false }: { readonly wild?: boolean; readonly last?: boolean }): number {
  if (isError(value)) return -1;
  if (wild && typeof value === 'string' && hasWildcards(value)) {
    const pattern = wildcards(value);
    return scan(line, (other) => typeof other === 'string' && pattern.test(other), last);
  }
  if (line.area && !last && line.filled > 16) {
    const { area } = line;
    const index = onceAgain(at, area, 'places', () => {
      const places = new Map<string | number | boolean, number>();
      at.book.each(area, (other, row, column) => {
        const key = keyOf(other);
        if (key !== undefined && !places.has(key)) places.set(key, row - area.top + column - area.left);
      });
      return places;
    });
    if (index) return index.get(keyOf(value)!) ?? -1;
  }
  if (typeof value === 'string') return scan(line, (other) => typeof other === 'string' && sameText(other, value), last);
  return scan(line, (other) => sameKind(other, value) && compare(other, value) === 0, last);
}

export function scan(line: Line, test: (value: Value) => boolean, last = false): number {
  if (last) {
    for (let i = line.filled - 1; i >= 0; i--) if (test(line.at(i))) return i;
  } else for (let i = 0; i < line.filled; i++) if (test(line.at(i))) return i;
  return -1;
}

// Numbers, text, logical values, errors and nothing, in this order.
const rank = (value: Value): number => (value === null ? 2 : isError(value) ? 1 : 0);
export const compareAll = (a: Value, b: Value): number => rank(a) - rank(b) || (rank(a) ? 0 : compare(a, b));

// In a sorted line, the last place of what is not greater than the value (or with `descending`, not less), by halving.
// With an `order` of their own, all values count; without, only those of the kind that is looked for.
export function findSorted(line: Line, wanted: Value, descending = false, order?: (a: Value, b: Value) => number): number {
  const value = order ? wanted : wanted ?? 0;
  if (isError(value)) return -1;
  let low = 0, high = line.filled - 1, found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    let probe = middle;                    // values of another kind say nothing: look further on
    if (!order) while (probe <= high && !sameKind(line.at(probe), value)) probe++;
    if (probe > high) {
      high = middle - 1;
      continue;
    }
    if ((order ?? compare)(line.at(probe), value) * (descending ? -1 : 1) <= 0) {
      found = probe;
      low = probe + 1;
    } else high = middle - 1;
  }
  return found;
}

// For MATCH(…,-1): the last of those at the beginning that are not less than the value, or the first that is the same.
export function findDescending(line: Line, wanted: Value): number {
  const value = wanted ?? 0;
  let found = -1;
  for (let i = 0; i < line.filled; i++) {
    const other = line.at(i);
    if (!sameKind(other, value)) continue;
    const order = compare(other, value);
    if (order < 0) break;
    found = i;
    if (order === 0) break;
  }
  return found;
}

// The place of the value nearest below (`side` -1) or above (1), in a line in any order.
export function findNearest(line: Line, wanted: Value, side: -1 | 1, last = false): number {
  let best = -1;
  for (let step = 0; step < line.filled; step++) {
    const i = last ? line.filled - 1 - step : step;
    if (Math.sign(compareAll(line.at(i), wanted)) === side && (best < 0 || compareAll(line.at(i), line.at(best)) * side < 0)) best = i;
  }
  return best < 0 && side > 0 && line.filled < line.length && wanted !== null ? line.filled : best;
}
