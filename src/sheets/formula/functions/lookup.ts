// Finding things in tables, and places themselves: ROW, OFFSET, INDIRECT.
import { MAX_COLUMNS, MAX_ROWS } from '../../grid.ts';
import { areaName, columnName, prefixName, scanR1C1 } from '../../refs.ts';
import type { CellError } from '../../model.ts';
import { toLogical, toNumber } from '../coerce.ts';
import { addressPrefix, indirectAddress } from '../odf-address.ts';
import {
  any, type At, forCells, type Functions, fn, fnAt, floored, integer, number, liveReference, logical, matrix, omittable, optional, type Param, raw, rawArray, reference, text,
  present, toMatrix, variadicAt,
} from '../signature.ts';
import { type Area, beyond, heightOf, isError, Matrix, NA, Reference, REF, type Result, VALUE, type Value, widthOf } from '../values.ts';
import { longKey } from './criteria.ts';
import { findByHalving, findDescending, findExact, findNearest, findSorted, type Line, lineOf, scan, scanValues, type Table, tableOf } from './finding.ts';
import { regex } from './regex.ts';

const look: Param<Table> = { takes: 'range', convert: tableOf };
// A number given as the table, including one in text, is searched without ever finding anything.
const wide: Param<Table | undefined> = { ...look, convert: (result, at) => {
  if (typeof result === 'string') return isError(toNumber(result, at.book.date1904)) ? VALUE : undefined;
  return typeof result === 'number' || typeof result === 'boolean' ? undefined : tableOf(result, at);
} };

function inTable(at: At, value: Value, table: Table | undefined, wanted: Value, isSorted: Value, down: boolean): Value {
  if (isError(value)) return value;
  const sorted = toLogical(isSorted), index = toNumber(wanted, at.book.date1904);
  if (isError(wanted)) return wanted;
  if (isError(sorted)) return sorted;
  if (isError(index)) return VALUE;        // it is not a number
  if (!table) return NA;                   // a number, where a table is asked for
  const line = lineOf(table, down);
  const place = sorted ? findSorted(line, value, at) : findExact(line, value, at, { legacy: true });
  if (place < 0) return NA;
  if (index < 1) return VALUE;
  if (index >= (down ? table.columns : table.rows) + 1) return REF;
  return down ? table.at(place, Math.trunc(index) - 1) : table.at(Math.trunc(index) - 1, place);
}

// The row or column that a table with only one of them is; undefined for others.
const onlyLine = (table: Table): Line | undefined => (table.columns === 1 ? lineOf(table, true) : table.rows === 1 ? lineOf(table, false) : undefined);

// For XLOOKUP and XMATCH an empty cell is a value like others, and the greatest of all.
function placeOfNothing(line: Line, last: boolean): number {
  if (last && line.filled < line.length) return line.length - 1;
  const place = scan(line, (other) => other === null, last);
  return place < 0 && line.filled < line.length ? line.filled : place;
}

function placeOf(at: At, value: Value, line: Line, match = 0, search = 1): number | CellError {
  if (isError(value)) return value;
  if (![-1, 0, 1, 2, 3].includes(match) || ![-2, -1, 1, 2].includes(search)) return VALUE;
  const last = search === -1;
  const halving = Math.abs(search) === 2;
  if (match >= 2 && halving) return VALUE;
  const empty = value === null ? placeOfNothing(line, last) : -1;
  if (empty >= 0) return empty;
  if (match === 2) return value === null ? -1 : findExact(line, value, at, { last });
  if (match === 3) {
    const pattern = regex(String(value ?? ''));
    return isError(pattern) ? pattern : scanValues(line, at, (other) => typeof other === 'string' && pattern.test(other), last);
  }
  if (halving) {
    const { same, before } = findByHalving(line, value, search === -2);
    if (same >= 0 || match === 0) return same;
    const place = (match === -1) === (search === 2) ? before - 1 : before;
    return place < line.length ? place : -1;
  }
  const exact = value === null ? -1 : findExact(line, value, at, { wild: false, last });
  return exact >= 0 || match === 0 ? exact : findNearest(line, value, match === -1 ? -1 : 1, at, last);
}

// Part of a range stays a reference, part of an array is an array.
function part(at: At, source: Result, row: number, column: number, rows: number, columns: number, asArray = false): Result {
  if (source instanceof Reference) {
    const { sheet, top, left } = source.areas[0]!;
    return new Reference([{ sheet, top: top + row, left: left + column, bottom: top + row + rows - 1, right: left + column + columns - 1 }]);
  }
  const values = toMatrix(source, at);
  if (isError(values)) return values;
  return !asArray && rows === 1 && columns === 1 ? values.at(row, column) : Matrix.build(rows, columns, (r, c) => values.at(row + r, column + c));
}

function index(at: At, source: Result, place?: number, column?: number, area = 1): Result {
  if (isError(source)) return source;
  if (source === undefined) return VALUE;
  let row = place ?? 0;
  const areas = source instanceof Reference ? source.areas : [];
  if (area < 1 || area > Math.max(1, areas.length)) return REF;
  const from = source instanceof Reference ? new Reference([areas[area - 1]!]) : source;
  const table = tableOf(from, at);
  if (isError(table)) return table;
  if (column === undefined && table.rows === 1 && table.columns > 1) [row, column] = [1, row]; // in a single row the number is that of the column
  const isUnclear = column === undefined && place !== undefined && source instanceof Reference && table.rows > 1 && table.columns > 1;
  column ??= table.rows === 1 ? 1 : 0;
  if (row < 0 || column < 0) return VALUE;
  if (isUnclear) return REF;
  if (row > table.rows || column > table.columns) return REF;
  // Asking for an entire row or column gives an array even when it contains just one value.
  return part(at, from, Math.max(0, row - 1), Math.max(0, column - 1), row ? 1 : table.rows, column ? 1 : table.columns, !row || !column);
}

const place = <T>(param: Param<T>): Param<T> => ({ ...param, place: true });
const firstArea = (at: At, where: Reference | undefined): Area =>
  where?.areas[0] ?? at.fixed ?? { sheet: at.sheet, top: at.row, left: at.column, bottom: at.row, right: at.column };

function indirect(at: At, source: string, a1 = true): Result {
  const name = source.trim();
  if (name === '' || name.startsWith('!')) return REF; // the name of the sheet is missing
  // A calculated text or another cell can supply a Calc address too. R1C1 always uses !.
  let formula = a1 && at.book.workbook.dialect === 'opendocument' ? indirectAddress(name) ?? name : name;
  if (!a1) {
    const split = name.lastIndexOf('!') + 1;
    if ([...name.slice(split).matchAll(/[RC]\[(-?\d+)\]/gi)].some(([part, by]) => Math.abs(Number(by)) >= (/^r/i.test(part) ? MAX_ROWS : MAX_COLUMNS))) return REF;
    const found = scanR1C1(name, split, at);
    if (found?.end !== name.length) return REF;
    formula = name.slice(0, split) + areaName(found.area);
  }
  const result = at.book.evaluate(formula, at);
  return result instanceof Reference ? result : REF;
}

// Of OFFSET: less than one row or column is one.
const sizeOf = (size: number | undefined): number | undefined => (size === undefined ? undefined : size > 0 && size < 1 ? 1 : Math.trunc(size));

const oneTable = place({ ...look, takes: 'array', convert: (result, at) => (result instanceof Reference && result.areas.length > 1 ? REF : look.convert(result, at)) });

// Where something is looked for cannot be left out. MATCH takes no single value there either, but a single cell.
const lookIn = { ...look, convert: ((result, at) => (result === undefined || result === null ? VALUE : look.convert(result, at))) as typeof look.convert };
const lookInCells = { ...look, convert: ((result, at) => (result instanceof Reference || result instanceof Matrix || isError(result ?? null) ? look.convert(result, at) : typeof result === 'string' ? VALUE : NA)) as typeof look.convert };

const legacyKey: Param<Value> = { ...any, convert: (result, at) => {
  const key = any.convert(result, at);
  return longKey(key, at) ? VALUE : key;
} };

// An omitted key is numeric zero. Calc distinguishes it from a reference to an empty cell.
const lookupKey: Param<Value> = { ...any, convert: (result, at) => result === undefined ? 0 : legacyKey.convert(result, at) };
const lookupVector = (output: boolean): Param<Table> => ({
  takes: 'array',
  convert: (result, at) => {
    const calc = at.book.workbook.dialect === 'opendocument';
    if (result === undefined) return output && calc ? tableOf(0, at) : VALUE;
    if (result instanceof Reference && result.areas.length !== 1) return calc ? REF : NA;
    return tableOf(result, at);
  },
});

export const functions: Functions = {
  VLOOKUP: fnAt([legacyKey, wide, any, optional(any)], (at, value, table, column, sorted = true) => inTable(at, value, table, column, sorted, true)),
  HLOOKUP: fnAt([legacyKey, wide, any, optional(any)], (at, value, table, row, sorted = true) => inTable(at, value, table, row, sorted, false)),
  MATCH: fnAt([legacyKey, lookInCells, optional({ ...integer, errors: true } as Param<number | CellError>)], (at, value, table, type = 1) => {
    if (isError(value)) return value;
    if (isError(type)) return type;
    const line = onlyLine(table);
    if (!line) return NA;
    const place = type === 0 ? findExact(line, value, at, { legacy: true }) : type < 0 ? findDescending(line, value, at) : findSorted(line, value, at);
    return place < 0 ? NA : place + 1;
  }),
  LOOKUP: fnAt([lookupKey, lookupVector(false), optional(lookupVector(true))], (at, value, table, results) => {
    if (isError(value)) return value;
    const calc = at.book.workbook.dialect === 'opendocument';
    if (results && results.rows > 1 && results.columns > 1) return calc ? REF : NA;
    if (calc && value === null) return NA;
    const down = table.rows >= table.columns;
    const place = findSorted(lineOf(table, down), value, at);
    if (place < 0) return NA;
    if (!results) return down ? table.at(place, table.columns - 1) : table.at(table.rows - 1, place);
    // A short reference continues into the next cells. Even a one-cell reference extends
    // to the right. An inline or calculated array has no neighbors to read.
    if (!results.area && place >= Math.max(results.rows, results.columns)) return NA;
    return results.rows === 1 ? results.at(0, place) : results.at(place, 0);
  }, { reaches: ([, tables, given]) => {
    const table = tables?.[0], results = given?.[0];
    if (!table || !results) return [];
    const length = Math.max(heightOf(table), widthOf(table));
    if (heightOf(results) === 1) return beyond(results, 1, length);
    return widthOf(results) === 1 ? beyond(results, length, 1) : [];
  } }),
  XMATCH: fnAt([any, lookIn, omittable(integer), omittable(integer)], (at, value, table, match, search) => {
    const line = onlyLine(table);
    const place = line ? placeOf(at, value, line, match, search) : VALUE;
    return typeof place !== 'number' ? place : place < 0 ? NA : place + 1;
  }),
  XLOOKUP: fnAt([any, lookIn, raw, omittable(raw), omittable(integer), omittable(integer)], (at, value, table, results, otherwise, match, search) => {
    if (results === undefined) return VALUE;
    const line = onlyLine(table), found = tableOf(results, at);
    if (!line || isError(found)) return VALUE;
    const down = table.columns === 1 && (table.rows > 1 || found.rows === 1);
    if ((down ? found.rows : found.columns) !== line.length) return VALUE;
    const place = placeOf(at, value, line, match, search);
    if (typeof place !== 'number') return place;
    if (place < 0) return otherwise === undefined ? NA : otherwise;
    return down ? part(at, results, place, 0, 1, found.columns) : part(at, results, 0, place, found.rows, 1);
  }),
  INDEX: fnAt([rawArray, optional(floored), optional(floored), optional(integer)], index),

  ROW: fnAt([optional(place(reference))], (at, where) => {
    if (where && where.areas.length > 1) return REF;
    const { top, bottom } = firstArea(at, where);
    return top === bottom ? top + 1 : Matrix.build(bottom - top + 1, 1, (row) => top + row + 1);
  }, { position: true }),
  COLUMN: fnAt([optional(place(reference))], (at, where) => {
    if (where && where.areas.length > 1) return REF;
    const { left, right } = firstArea(at, where);
    return left === right ? left + 1 : Matrix.build(1, right - left + 1, (_, column) => left + column + 1);
  }, { position: true }),
  ROWS: fnAt([oneTable], (_, table) => table.rows, { position: true }),
  COLUMNS: fnAt([oneTable], (_, table) => table.columns, { position: true }),
  AREAS: fn([place(reference)], ({ areas }) => areas.length, { position: true }),
  TRANSPOSE: fn([matrix], (values) => values.transposed()),

  ADDRESS: fnAt([integer, present(integer), omittable(integer), omittable(logical), optional(text)], (at, row, column, kind = 1, a1 = true, sheet) => {
    if (kind < 1 || kind > 4) return VALUE;
    const fixedRow = kind <= 2, fixedColumn = kind % 2 === 1;
    if (a1 || fixedRow ? row < 1 || row > MAX_ROWS : Math.abs(row) >= MAX_ROWS) return VALUE;
    if (a1 || fixedColumn ? column < 1 || column > MAX_COLUMNS : Math.abs(column) >= MAX_COLUMNS) return VALUE;
    const relative = (offset: number): string => offset === 0 ? '' : `[${offset}]`;
    const cell = a1
      ? `${fixedColumn ? '$' : ''}${columnName(column - 1)}${fixedRow ? '$' : ''}${row}`
      : `R${fixedRow ? row : relative(row)}C${fixedColumn ? column : relative(column)}`;
    if (sheet === undefined) return cell;
    if (at.book.workbook.dialect === 'opendocument') return addressPrefix(sheet, a1) + cell;
    // Excel treats surrogate pairs as ordinary letters and only quotes [Book1]Sheet1 in R1C1 addresses.
    const plain = a1 ? /^(\[[\p{L}\p{N}_.]+\])?[\p{L}\p{N}_.\u{10000}-\u{10ffff}]*$/u : /^[\p{L}\p{N}_.\u{10000}-\u{10ffff}]*$/u;
    return (plain.test(sheet) && !/^[\d.]/.test(sheet) && !(a1 && /^(?:[A-Z]{1,3}\d{1,7}|R\d*C\d*|R|C|TRUE|FALSE)$/i.test(sheet)) ? `${sheet}!` : prefixName({ sheet })) + cell;
  }),
  OFFSET: fnAt([place(liveReference), integer, integer, omittable(number), omittable(number)], (_, where, down, across, height, width) => {
    const [area] = where.areas;
    if (!area || where.areas.length > 1) return VALUE;
    const rows = sizeOf(height) ?? area.bottom - area.top + 1, columns = sizeOf(width) ?? area.right - area.left + 1;
    if (!rows || !columns) return REF;
    // A negative size goes up or to the left.
    const top = area.top + down + (rows < 0 ? rows + 1 : 0), left = area.left + across + (columns < 0 ? columns + 1 : 0);
    const bottom = top + Math.abs(rows) - 1, right = left + Math.abs(columns) - 1;
    return top < 0 || left < 0 || bottom >= MAX_ROWS || right >= MAX_COLUMNS ? REF : new Reference([{ sheet: area.sheet, top, left, bottom, right }]);
  }, { volatile: true, places: true }),
  INDIRECT: fnAt([text, optional(logical)], indirect, { volatile: true, places: true }),
  // What the first cell would show if the cells after it had the values that follow each.
  'MULTIPLE.OPERATIONS': variadicAt([reference], [reference, any] as readonly Param<Reference | Value>[], (at, target, ...pairs) => {
    const inputs = pairs.filter((_, i) => i % 2 === 0).map((one) => (one instanceof Reference ? one.areas[0] : undefined)).filter((area) => area !== undefined);
    const values = pairs.filter((one, i): one is Value => i % 2 === 1 && !(one instanceof Reference));
    const [cell] = target.areas;
    return cell && inputs.length === values.length ? at.book.suppose({ ...cell, row: cell.top, column: cell.left }, inputs, values, at) : VALUE;
  }),
  FORMULATEXT: fnAt([reference], (at, { areas: [area] }) => {
    if (!area) return REF;
    return forCells(at, area, (row, column) => at.book.formulaAt(area.sheet, row, column, 'displayed') ?? NA);
  }, { position: true }),
};

