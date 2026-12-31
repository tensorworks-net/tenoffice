// Finds a value in a row or column, for MATCH, VLOOKUP, XLOOKUP and the others.
import type { CellError } from '../../model.ts';
import { compare, round15, sameText } from '../coerce.ts';
import { type At, onceAgain } from '../signature.ts';
import { type Area, isError, Lambda, Matrix, Reference, type Result, VALUE, type Value } from '../values.ts';
import { longKey, wildcards } from './criteria.ts';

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

// Visit nonempty cells in order, skipping unused blocks. Stop at the match
// even in a reverse search, so unrelated pending cells do not become inputs.
export function scanValues(line: Line, at: At, test: (value: Value, index: number) => boolean, last: boolean, from = 0, until = line.filled - 1): number {
  const { area } = line;
  if (until < from) return -1;
  if (until - from < 63 || !area || area.sheet >= at.book.workbook.sheets.length || (last && area.left !== area.right)) {
    for (let step = 0; step <= until - from; step++) {
      const index = last ? until - step : from + step, value = line.at(index);
      if (value !== null && test(value, index)) return index;
    }
    return -1;
  }
  let found = -1;
  const { sheet, top, left } = area;
  if (last) {
    at.book.sheets[sheet]!.backColumn(left, top + from, top + until, (row) => {
      const value = at.book.read(sheet, row, left);
      if (value === null || !test(value, row - top)) return false;
      found = row - top;
      return true;
    });
  } else {
    const range = left === area.right ? { ...area, top: top + from, bottom: top + until } : { ...area, left: left + from, right: left + until };
    at.book.each(range, (value, row, column) => {
      const index = row - top + column - left;
      if (!test(value, index)) return false;
      found = index;
      return true;
    });
  }
  return found;
}

// Calc matches numeric 0 and 1 to FALSE and TRUE. Excel distinguishes logical values even in a range of cells.
const lookupValue = (value: Value, calc: boolean): Value => calc && typeof value === 'boolean' ? Number(value) : value;

// The first place of a value, or -1. Asked again, a range has an index of its values.
export function findExact(line: Line, wanted: Value, at: At, { wild = true, last = false, legacy = false }: { readonly wild?: boolean; readonly last?: boolean; readonly legacy?: boolean } = {}): number {
  const calc = at.book.workbook.dialect === 'opendocument', value = lookupValue(wanted, calc) ?? 0;
  if (isError(value)) return -1;
  if (wild && typeof value === 'string' && /[*?~]/.test(value)) {
    const pattern = wildcards(value);
    return scanValues(line, at, (other) => typeof other === 'string' && (!legacy || !longKey(other, at)) && pattern.test(other), last);
  }
  if (line.area && !last && line.filled > 16) {
    const { area } = line;
    const index = onceAgain(at, area, 'places', () => {
      const places = new Map<string | number | boolean, number>();
      at.book.each(area, (other, row, column) => {
        const key = keyOf(lookupValue(other, calc));
        if (key !== undefined && !places.has(key)) places.set(key, row - area.top + column - area.left);
      });
      return places;
    });
    if (index) return index.get(keyOf(value)!) ?? -1;
  }
  if (typeof value === 'string') return scanValues(line, at, (other) => typeof other === 'string' && sameText(other, value), last);
  return scanValues(line, at, (other) => {
    const candidate = lookupValue(other, calc);
    return sameKind(candidate, value) && compare(candidate, value) === 0;
  }, last);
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

const MANY = 500;                          // of the same: then halving is quicker than going through them

// In a sorted line, the last place of what is not greater than the value, by halving, for LOOKUP, MATCH and VLOOKUP. Only values of the
// kind that is looked for count. Once the value is found, the last of those that follow each other is taken. This and which places are
// looked at shows when the line is not sorted after all: then it is what Excel finds. It halves all of the line, not what is used of it.
export function findSorted(line: Line, wanted: Value, at: At): number {
  const value = wanted ?? 0;
  if (isError(value)) return -1;
  const eligible = (other: Value) => sameKind(other, value) && !longKey(other, at);
  let low = 0, high = line.length - 1, found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1, last = Math.min(high, line.filled - 1);
    // Excel skips candidates longer than 255 UTF-16 units, just as it does
    // values of a different kind. A sparse line can have a long gap here.
    const probe = middle > last ? -1 : eligible(line.at(middle)) ? middle : scanValues(line, at, eligible, false, middle + 1, last);
    const side = probe < 0 ? undefined : compare(line.at(probe), value);
    if (side === undefined) high = middle - 1;
    else if (side > 0) high = probe - 1;
    else {
      found = probe;
      if (side === 0) {
        const end = Math.min(high, probe + MANY);
        while (found < end && sameKind(line.at(found + 1), value) && compare(line.at(found + 1), value) === 0) found++;
        if (found < end || end === high) return found;
      }
      low = found + 1;
    }
  }
  return found;
}

// The same for XLOOKUP and XMATCH, where all values count: a place of the value, or -1, and how many are before it. Of several the
// same it is the first, or in a line that descends the last.
export function findByHalving(line: Line, wanted: Value, descending: boolean): { readonly same: number; readonly before: number } {
  let low = 0, high = line.length - 1, same = -1;
  while (low <= high) {
    const middle = (low + high) >> 1, side = compareAll(line.at(middle), wanted);
    if (side === 0) same = middle;
    if (descending ? side >= 0 : side < 0) low = middle + 1;
    else high = middle - 1;
  }
  return { same, before: low };
}

// For MATCH(…,-1): the last of those at the beginning that are not less than the value, or the first that is the same.
export function findDescending(line: Line, wanted: Value, at: At): number {
  const value = wanted ?? 0;
  let found = -1;
  scanValues(line, at, (other, i) => {
    if (!sameKind(other, value) || longKey(other, at)) return false;
    const order = compare(other, value);
    if (order < 0) return true;
    found = i;
    return order === 0;
  }, false);
  return found;
}

// The place of the nearest value in any order. Empty cells are greater than
// all populated cells, and the first or last gap is chosen in search order.
export function findNearest(line: Line, wanted: Value, side: -1 | 1, at: At, last = false): number {
  let best = -1, previous = -1, empty = -1, current: Value = null;
  const gap = (next: number) => {
    if (previous + 1 < next && (last || empty < 0)) empty = last ? next - 1 : previous + 1;
    previous = next;
  };
  scanValues(line, at, (other, index) => {
    gap(index);
    if (Math.sign(compareAll(other, wanted)) !== side) return false;
    const order = compareAll(other, current) * side;
    if (best < 0 || order < 0 || (last && !order)) {
      best = index;
      current = other;
    }
    return false;
  }, false);
  gap(line.length);
  return best < 0 && side > 0 && wanted !== null ? empty : best;
}
