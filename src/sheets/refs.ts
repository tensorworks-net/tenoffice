// Places in sheets as text, and back: 'B2', '$B$2:C9', 'B:C', '2:9', "'My sheet'!A1", 'Jan:Dec!A1', '[1]Sheet1!A1', and
// the same as R1C1. How they change when rows, columns, cells or sheets move is in shift.ts.
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from './grid.ts';

export interface Place {
  readonly row: number;
  readonly column: number;
  readonly fixedRow?: boolean;             // written with a $
  readonly fixedColumn?: boolean;
}

// What stands before the '!'. Nothing at all does in names that mean the sheet they are used in: '!$A$1'.
export interface SheetPrefix {
  readonly book?: string;                  // '1' for the first of the workbook's `externals`, or a file's name with its path
  readonly sheet?: string;
  readonly last?: string;                  // the last sheet of a 3D reference
}

// A place in a formula, as it is written there.
export interface Area {
  readonly from: Place;
  readonly to?: Place;                     // absent: one cell
  readonly whole?: 'rows' | 'columns';     // '2:9' and 'B:C', whose places go to the edges of the sheet
  readonly sheet?: SheetPrefix;
}

// ---- columns, cells and ranges ----

export function columnName(index: number): string {
  let name = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

// The index of a column by its letters, or -1 if there is none of that name.
export function columnIndex(name: string): number {
  let index = 0;
  for (let i = 0; i < name.length; i++) {
    const letter = (name.charCodeAt(i) & ~32) - 65;
    if (letter < 0 || letter > 25) return -1;
    index = index * 26 + letter + 1;
  }
  return index <= MAX_COLUMNS ? index - 1 : -1;
}

export const cellName = (row: number, column: number): string => columnName(column) + (row + 1);

export function parseCell(text: string): { row: number; column: number } | undefined {
  // Avoid the general area parser for the many A1 addresses in cached sheets.
  // Even A1:A1 is a range, so testing the resulting bounds would be ambiguous.
  if (text.length <= 10 && !text.includes(':')) {
    const cell = plainRange(text);
    if (cell) return { row: cell.top, column: cell.left };
  }
  const area = parseArea(text);
  return area && !area.to ? { row: area.from.row, column: area.from.column } : undefined;
}

// A merge, selection or validation usually comes as A1:B2. Read both corners without
// building the two Places and their Area, or looking for a workbook or sheet prefix.
function plainRange(text: string): CellRange | undefined {
  let at = 0, row = 0, column = 0;
  for (let corner = 0; corner < 2; corner++) {
    let start = at, code: number, x = 0, y = 0;
    while ((code = text.charCodeAt(at) & ~32) >= 65 && code <= 90) {
      x = x * 26 + code - 64;
      if (x > MAX_COLUMNS) return undefined;
      at++;
    }
    if (at === start || at - start > 3) return undefined;
    start = at;
    while ((code = text.charCodeAt(at)) >= 48 && code <= 57) {
      y = y * 10 + code - 48;
      if (at - start >= 7) return undefined;
      at++;
    }
    if (!y || y > MAX_ROWS) return undefined;
    if (corner) {
      if (at !== text.length) return undefined;
      return { top: Math.min(row, y) - 1, left: Math.min(column, x) - 1, bottom: Math.max(row, y) - 1, right: Math.max(column, x) - 1 };
    }
    if (at === text.length) return { top: y - 1, left: x - 1, bottom: y - 1, right: x - 1 };
    if (text[at++] !== ':') return undefined;
    column = x;
    row = y;
  }
  return undefined;
}

// A cell counts as a range of one. A sheet's name in front is not looked at.
export function parseRange(text: string): CellRange | undefined {
  const plain = plainRange(text);
  if (plain) return plain;
  const area = parseArea(text);
  return area && rangeOf(area);
}

export function rangeOf({ from, to = from }: Area): CellRange {
  return {
    top: Math.min(from.row, to.row), left: Math.min(from.column, to.column),
    bottom: Math.max(from.row, to.row), right: Math.max(from.column, to.column),
  };
}

export function areaOf({ top, left, bottom, right }: CellRange, fixed = false, sheet?: SheetPrefix): Area {
  const place = (row: number, column: number): Place =>
    fixed ? { row, column, fixedRow: true, fixedColumn: true } : { row, column };
  const whole = top === 0 && bottom === MAX_ROWS - 1 ? 'columns' : left === 0 && right === MAX_COLUMNS - 1 ? 'rows' : undefined;
  return {
    from: place(top, left),
    ...((whole || top !== bottom || left !== right) && { to: place(bottom, right) }),
    ...(whole && { whole }),
    ...(sheet && { sheet }),
  };
}

export const rangeName = (range: CellRange): string => areaName(areaOf(range));

// Lists of ranges are separated by spaces in files, by commas in formulas.
export const parseRanges = (text: string): CellRange[] =>
  text.split(/[\s,]+/).flatMap((part) => (part && parseRange(part)) || []);
export const rangesName = (ranges: readonly CellRange[]): string => ranges.map(rangeName).join(' ');

export const contains = (outer: CellRange, inner: CellRange): boolean =>
  outer.top <= inner.top && outer.left <= inner.left && outer.bottom >= inner.bottom && outer.right >= inner.right;

export function intersection(a: CellRange, b: CellRange): CellRange | undefined {
  const top = Math.max(a.top, b.top),
    left = Math.max(a.left, b.left),
    bottom = Math.min(a.bottom, b.bottom),
    right = Math.min(a.right, b.right);
  return top <= bottom && left <= right ? { top, left, bottom, right } : undefined;
}

// What is left of a range when another is cut out of it: above, left, right and below.
export function without(range: CellRange, hole: CellRange): CellRange[] {
  const shared = intersection(range, hole);
  if (!shared) return [range];
  return [
    { ...range, bottom: shared.top - 1 },
    { ...shared, left: range.left, right: shared.left - 1 },
    { ...shared, left: shared.right + 1, right: range.right },
    { ...range, top: shared.bottom + 1 },
  ].filter(({ top, left, bottom, right }) => top <= bottom && left <= right);
}

// The smallest range around all of them.
export function bounds(ranges: readonly CellRange[]): CellRange | undefined {
  return ranges.length
    ? ranges.reduce((a, b) => ({
        top: Math.min(a.top, b.top),
        left: Math.min(a.left, b.left),
        bottom: Math.max(a.bottom, b.bottom),
        right: Math.max(a.right, b.right),
      }))
    : undefined;
}

// ---- areas ----

// Not followed by more of a name, nor by what makes it a function or a table: A1B, LOG10(, T1[
const END = '(?![\\p{L}\\p{M}\\p{N}_.\\\\?\u30fb\uff65([])';
const A1 = new RegExp(
  `(\\$?)([A-Za-z]{1,3})(\\$?)(\\d{1,7})${END}|(\\$?)([A-Za-z]{1,3}):(\\$?)([A-Za-z]{1,3})${END}|(\\$?)(\\d{1,7}):(\\$?)(\\d{1,7})${END}`,
  'uy',
);

// Reads an area that begins at an index of a text, and says where it ends.
export function scanArea(source: string, at: number): { readonly area: Area; readonly end: number } | undefined {
  const first = scanPart(source, at);
  if (!first || first.area.to || source[first.end] !== ':') return first;
  const second = scanPart(source, first.end + 1);
  return second && !second.area.to ? { area: { from: first.area.from, to: second.area.from }, end: second.end } : first;
}

function scanPart(source: string, at: number): { readonly area: Area; readonly end: number } | undefined {
  A1.lastIndex = at;
  const m = A1.exec(source);
  if (!m) return undefined;
  const end = A1.lastIndex;
  if (m[2] !== undefined) {
    const from = place(Number(m[4]) - 1, columnIndex(m[2]), m[3] !== '', m[1] !== '');
    return from && { area: { from }, end };
  }
  const columns = m[6] !== undefined;
  const from = columns ? place(0, columnIndex(m[6]!), false, m[5] !== '') : place(Number(m[10]) - 1, 0, m[9] !== '', false);
  const to = columns
    ? place(MAX_ROWS - 1, columnIndex(m[8]!), false, m[7] !== '')
    : place(Number(m[12]) - 1, MAX_COLUMNS - 1, m[11] !== '', false);
  return from && to && { area: { from, to, whole: columns ? 'columns' : 'rows' }, end };
}

const place = (row: number, column: number, fixedRow: boolean, fixedColumn: boolean): Place | undefined =>
  (row < 0 || row >= MAX_ROWS || column < 0 || column >= MAX_COLUMNS ? undefined : placeOf(row, column, fixedRow, fixedColumn));

// Written out, because hundreds of thousands are made when a row comes in.
export function placeOf(row: number, column: number, fixedRow = false, fixedColumn = false): Place {
  if (fixedRow) return fixedColumn ? { row, column, fixedRow, fixedColumn } : { row, column, fixedRow };
  return fixedColumn ? { row, column, fixedColumn } : { row, column };
}

export function parseArea(text: string): Area | undefined {
  const prefix = scanPrefix(text, 0);
  const found = scanArea(text, prefix?.end ?? 0);
  if (found?.end !== text.length) return undefined;
  return prefix ? { ...found.area, sheet: prefix.sheet } : found.area;
}

export function areaName({ from, to, whole, sheet }: Area): string {
  const before = sheet ? prefixName(sheet) : '';
  if (!to) return before + placeName(from);
  if (whole === 'columns') return `${before}${columnPart(from)}:${columnPart(to)}`;
  if (whole === 'rows') return `${before}${rowPart(from)}:${rowPart(to)}`;
  return `${before}${placeName(from)}:${placeName(to)}`;
}

const columnPart = ({ column, fixedColumn }: Place): string => (fixedColumn ? '$' : '') + columnName(column);
const rowPart = ({ row, fixedRow }: Place): string => `${fixedRow ? '$' : ''}${row + 1}`;
const placeName = (place: Place): string => columnPart(place) + rowPart(place);

// ---- sheets ----

const PLAIN = '[\\p{L}\\p{M}\\p{N}_.\\\\?\u30fb\uff65]+';               // for Excel the middle dots of Japanese are letters
const QUOTED = "'(?:[^']|'')*'";
const PREFIX = new RegExp(`(?:(${QUOTED})(?::(${QUOTED}))?|((?:\\[[^\\[\\]]*\\])?(?:${PLAIN}(?::${PLAIN})?)?))!`, 'uy');

// Reads what is before a '!', if there is one, and says where the rest begins.
export function scanPrefix(source: string, at: number): { readonly sheet: SheetPrefix; readonly end: number } | undefined {
  PREFIX.lastIndex = at;
  const m = PREFIX.exec(source);
  if (!m) return undefined;
  const text =
    m[1] === undefined ? m[3]! : [m[1], m[2]].flatMap((part) => (part ? part.slice(1, -1).replaceAll("''", "'") : [])).join(':');
  const open = text.lastIndexOf('['), close = text.indexOf(']', open);
  const book = open >= 0 && close > open ? text.slice(0, open) + text.slice(open + 1, close) : undefined;
  const [sheet = '', last] = text.slice(book === undefined ? 0 : close + 1).split(':');
  return {
    sheet: { ...(book !== undefined && { book }), ...(sheet && { sheet }), ...(last && { last }) },
    end: PREFIX.lastIndex,
  };
}

// Excel has quotes around whatever begins like a cell of the R1C1 kind ('C3PO', 'R2D2'), and around most names with a point in them ('Rev.C',
// 'Q1.2024', but not Sheet.1). LibreOffice has them around all of these, and both read them everywhere.
const NEEDS_NO_QUOTES = /^[\p{L}_\\][\p{L}\p{M}\p{N}_\\]*$/u;
const LOOKS_LIKE_A_CELL = /^(?:[a-z]{1,3}\d+$|(?:r|c|rc)(?:\d|$)|(?:true|false)$)/i;
const isPlainName = (name: string): boolean => NEEDS_NO_QUOTES.test(name) && !LOOKS_LIKE_A_CELL.test(name);

export function prefixName({ book, sheet, last }: SheetPrefix): string {
  const slash = book === undefined ? -1 : Math.max(book.lastIndexOf('\\'), book.lastIndexOf('/'));
  const text =
    (book === undefined ? '' : `${book.slice(0, slash + 1)}[${book.slice(slash + 1)}]`) +
    (sheet ?? '') +
    (last === undefined ? '' : `:${last}`);
  const plain =
    slash < 0 && /^[\p{L}\p{N}_.]*$/u.test(book ?? '') && [sheet, last].every((name) => name === undefined || isPlainName(name));
  return plain ? `${text}!` : `'${text.replaceAll("'", "''")}'!`;
}

// Sheets and names are the same whatever their case.
export const sameName = (a: string, b: string): boolean => a === b || a.toLowerCase() === b.toLowerCase();

// ---- R1C1 ----

const R1C1 = new RegExp(`(?:[Rr](\\d+|\\[-?\\d+\\])?[Cc](\\d+|\\[-?\\d+\\])?|([RrCc])(\\d+|\\[-?\\d+\\])?)${END}`, 'uy');

// As scanArea. What is relative counts from `origin`, and goes on at the other edge when it leaves the sheet.
export function scanR1C1(
  source: string, at: number,
  origin: { readonly row: number; readonly column: number },
): { readonly area: Area; readonly end: number } | undefined {
  const first = scanR1C1Part(source, at, origin);
  if (!first || source[first.end] !== ':') return first;
  const second = scanR1C1Part(source, first.end + 1, origin);
  if (!second || second.area.whole !== first.area.whole) return first;
  const { from, to, whole } = first.area;
  return { area: { from, to: whole ? second.area.to! : second.area.from, ...(whole && { whole }) }, end: second.end };
}

function scanR1C1Part(
  source: string, at: number,
  origin: { readonly row: number; readonly column: number },
): { readonly area: Area; readonly end: number } | undefined {
  R1C1.lastIndex = at;
  const m = R1C1.exec(source);
  if (!m) return undefined;
  const end = R1C1.lastIndex;
  const index = (text: string | undefined, base: number, limit: number): number =>
    text === undefined
      ? base
      : text[0] === '['
        ? (((base + Number(text.slice(1, -1))) % limit) + limit) % limit
        : Number(text) - 1;
  const isFixed = (text: string | undefined): boolean => text !== undefined && text[0] !== '[';
  if (m[3] === undefined) {
    const from = place(index(m[1], origin.row, MAX_ROWS), index(m[2], origin.column, MAX_COLUMNS), isFixed(m[1]), isFixed(m[2]));
    return from && { area: { from }, end };
  }
  const rows = m[3].toLowerCase() === 'r',
    fixed = isFixed(m[4]);
  const line = index(m[4], rows ? origin.row : origin.column, rows ? MAX_ROWS : MAX_COLUMNS);
  const from = rows ? place(line, 0, fixed, false) : place(0, line, false, fixed);
  const to = rows ? place(line, MAX_COLUMNS - 1, fixed, false) : place(MAX_ROWS - 1, line, false, fixed);
  return from && to && { area: { from, to, whole: rows ? 'rows' : 'columns' }, end };
}

export function r1c1Name({ from, to, whole, sheet }: Area, origin: { readonly row: number; readonly column: number }): string {
  const part = (letter: string, index: number, fixed: boolean | undefined, base: number): string =>
    fixed ? `${letter}${index + 1}` : index === base ? letter : `${letter}[${index - base}]`;
  const name = (place: Place): string =>
    (whole === 'columns' ? '' : part('R', place.row, place.fixedRow, origin.row)) +
    (whole === 'rows' ? '' : part('C', place.column, place.fixedColumn, origin.column));
  const first = name(from), last = to && name(to);
  return (sheet ? prefixName(sheet) : '') + (last === undefined || (whole && last === first) ? first : `${first}:${last}`);
}
