// From the tokens of a formula to its text. Tokens are in the order they are calculated ("1 2 +"), so what the operands
// say is put on a stack, and an operator or a function takes from there what it joins. Parentheses, spaces and line
// breaks are tokens too: the text is what was typed.
//
// All versions of BIFF have the same tokens, numbered alike. They differ in how places are written, in how sheets and
// names are found (which is left to `Links`), and in the length of some that hold nothing to be read.
import { original } from '../../formula/readable.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../../grid.ts';
import { constantText } from '../../formula/print.ts';
import { columnName } from '../../refs.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { COMMAND, functionByNumber, USER_DEFINED } from '../functions.ts';
import { cellError, errorName } from '../../../core/ole/biff/values.ts';

export interface Links {
  readonly biff: number;                   // the version: 2, 3, 4, 5, 8, or 12 for xlsb
  sheet(tokens: Reader): string;           // reads which sheets a 3D reference is to: 'Data!', or '#REF!' if they are gone
  name(tokens: Reader): string;
  externalName(tokens: Reader): string;
  other?(sheet: number): OtherSheet;       // before Excel 5: the one that tokens refer to until it is said that they no longer do
  text(tokens: Reader): string;            // a text in quotes, without them
  table?(tokens: Reader, extra: Reader): string;
  field?(index: number): string;           // in formulas of pivot tables
}

export interface OtherSheet {
  readonly prefix: string;                 // as `Links.sheet` gives it
  name(tokens: Reader): string;
}

export interface Cell {
  readonly row: number;
  readonly column: number;
}

const BINARY: Readonly<Record<number, string>> = {
  0x03: '+', 0x04: '-', 0x05: '*', 0x06: '/', 0x07: '^', 0x08: '&', 0x09: '<', 0x0a: '<=', 0x0b: '=', 0x0c: '>=', 0x0d: '>',
  0x0e: '<>', 0x0f: ' ', 0x10: ',', 0x11: ':',
};
const LOST = '#REF!';

// `cell` is where the formula is, which what is relative in shared formulas counts from. `wraps`: a formula of a cell
// goes on at the other edge of the sheet as it was in Excel 97; a name, which has no cell, does so at the edge it has now.
// In names also places on other sheets are distances.
export const readFormula = (tokens: Reader, extra: Reader, links: Links, cell?: Cell, wraps = false): string => original(printed(tokens, extra, links, cell, wraps));

function printed(tokens: Reader, extra: Reader, links: Links, cell: Cell | undefined, wraps: boolean): string {
  const { biff } = links, from = cell ?? { row: 0, column: 0 }, fromElsewhere = cell ? undefined : from;
  const stack: string[] = [];
  let before = '', open = '', close = '';  // spaces for the token to come
  let other: OtherSheet | undefined;
  const pop = (): string => {
    const text = stack.pop();
    if (text === undefined) throw new RangeError('A formula has more operators than operands');
    return text;
  };
  const push = (text: string): void => {
    stack.push(before ? before + text : text);
    before = '';
  };
  const pushPlace = (place: string): void => push(!other ? place : other.prefix === LOST ? LOST : other.prefix + place);
  const call = (name: string, count: number): void => {
    if (count > stack.length) throw new RangeError('A formula has too few arguments');
    push(callText(name, count ? stack.splice(-count) : [], close));
    close = '';
  };
  const callNumber = (number: number, count: number | undefined): void => {
    const info = functionByNumber(number);
    // Functions that take a fixed number of arguments do not say how many. Some took fewer once.
    count ??= info?.name === 'FIXED' ? 2 : info?.min ?? 0;
    if (number === USER_DEFINED && count > 0) {
      const args = count > 1 ? stack.splice(1 - count) : [], name = pop();
      push(callText(name, args, close));
      close = '';
    } else call(info?.name ?? '#NAME?', count);
  };

  while (tokens.left > 0) {
    const id = tokens.u8();
    const operator = BINARY[id];
    if (operator !== undefined) {
      const right = pop(), left = pop(), space = before;
      before = '';
      stack.push(left + space + operator + right);
      continue;
    }
    // The upper bits of operands say whether a reference, a value or an array is wanted.
    switch (id < 0x40 ? id : (id & 0x1f) | 0x20) {
      // of an array or a shared formula, which is found by its cell
      case 0x01: tokens.skip(biff === 2 ? 3 : 4); push(LOST); break;
      case 0x02: tokens.skip(biff === 2 ? 3 : 4); push(LOST); break; // of a data table
      case 0x12: push(`+${pop()}`); break;
      case 0x13: push(`-${pop()}`); break;
      case 0x14: { const operand = pop(); stack.push(`${operand}${before}%`); before = ''; break; }
      case 0x15: {
        const inner = pop();
        stack.push(`${before}${open}(${inner}${close})`);
        before = open = close = '';
        break;
      }
      case 0x16: push(''); break;
      case 0x17: push(`"${links.text(tokens).replaceAll('"', '""')}"`); break;
      case 0x18: {
        const kind = tokens.u8();
        if (kind === 0x19 && links.table) push(links.table(tokens, extra));
        else if (kind === 0x1d) push(links.field?.(tokens.u32()) ?? '#NAME?');
        else {
          const place = labelPlace(kind, tokens, extra, from);
          if (place !== undefined) push(place);
        }
        break;
      }
      case 0x19: {
        const kind = tokens.u8(), value = biff === 2 ? tokens.u8() : tokens.u16();
        if (kind & 0x04) tokens.skip((value + 1) * (biff === 2 ? 1 : 2)); // where the choices of CHOOSE begin
        else if (kind & 0x10) call('SUM', 1);
        else if (kind & 0x40) {
          const space = (value & 1 ? '\n' : ' ').repeat(value >> 8), where = value & 0xff;
          if (where === 2 || where === 3) open += space;
          else if (where === 4 || where === 5) close += space;
          else before += space;
        }
        break;
      }
      case 0x1a: {
        const sheet = tokens.skip(biff === 2 ? 4 : 6).u16();
        tokens.skip(biff === 2 ? 1 : 2);
        other = links.other?.(sheet);
        break;
      }
      case 0x1b: other = undefined; tokens.skip(biff === 2 ? 3 : 4); break;
      case 0x1c: push(errorName(tokens.u8())); break;
      case 0x1d: push(tokens.u8() ? 'TRUE' : 'FALSE'); break;
      case 0x1e: push(String(tokens.u16())); break;
      case 0x1f: push(constantText(tokens.f64())); break;
      case 0x20: tokens.skip(biff === 2 ? 6 : biff === 12 ? 14 : 7); push(arrayText(extra, biff, links)); break;
      case 0x21: callNumber(biff < 4 ? tokens.u8() : tokens.u16(), undefined); break;
      case 0x22: {
        const count = tokens.u8() & 0x7f, number = biff < 4 ? tokens.u8() : tokens.u16();
        callNumber(number, count);
        break;
      }
      case 0x38: {
        const count = tokens.u8() & 0x7f;
        callNumber(COMMAND | (biff < 4 ? tokens.u8() : tokens.u16()), count);
        break;
      }
      case 0x23: push((other ?? links).name(tokens)); break;
      case 0x24: pushPlace(cellText(tokens, biff)); break;
      case 0x25: pushPlace(areaText(tokens, biff)); break;
      // what the expression that follows gave when last calculated
      case 0x26: tokens.skip(biff === 2 ? 4 : 6); skipAreas(extra, biff); break;
      case 0x27: case 0x28: tokens.skip(biff === 2 ? 4 : 6); break;
      case 0x29: tokens.skip(biff === 2 ? 1 : 2); break;
      case 0x2a: tokens.skip(cellSize(biff)); pushPlace(LOST); break;
      case 0x2b: tokens.skip(cellSize(biff) * 2); pushPlace(LOST); break;
      case 0x2c: pushPlace(cellText(tokens, biff, from, wraps)); break;
      case 0x2d: pushPlace(areaText(tokens, biff, from, wraps)); break;
      case 0x2e: case 0x2f: tokens.skip(biff === 2 ? 1 : 2); break;
      case 0x39: push(links.externalName(tokens)); break;
      case 0x3a: { const sheet = links.sheet(tokens); push(sheet + cellText(tokens, biff, fromElsewhere)); break; }
      case 0x3b: { const sheet = links.sheet(tokens); push(sheet + areaText(tokens, biff, fromElsewhere)); break; }
      case 0x3c: {
        const sheet = links.sheet(tokens);
        tokens.skip(cellSize(biff));
        push(sheet === LOST ? LOST : sheet + LOST);
        break;
      }
      case 0x3d: {
        const sheet = links.sheet(tokens);
        tokens.skip(cellSize(biff) * 2);
        push(sheet === LOST ? LOST : sheet + LOST);
        break;
      }
      default: throw new RangeError(`There is no token ${id}`);
    }
  }
  if (stack.length !== 1) throw new RangeError('A formula has more than one result');
  return stack[0]! + before;
}

export const OWN_BOOK = '[0]!';            // in front of a name of the workbook where the sheet has one of its own by that name

// Functions newer than the format are names with a prefix, and two of them have become operators.
const PREFIX = /^(?:_xl(?:fn|ws|udf|pm)\.)+/;
export const plainName = (name: string): string => (name.startsWith('_xl') ? name.replace(PREFIX, '') : name);

function callText(name: string, args: readonly string[], close: string): string {
  if (args.length === 1 && name === 'SINGLE') return `@${args[0]}`;
  if (args.length === 1 && name === 'ANCHORARRAY') return `${args[0]}#`;
  return `${name}(${args.join(',')}${close})`;
}

// ---- places ----

const names: string[] = [];
const column = (index: number): string => (names[index] ??= columnName(index));

const cellSize = (biff: number): number => (biff === 12 ? 6 : biff === 8 ? 4 : 3);

// Rows and columns, each with whether it is relative. Before Excel 97 both flags are with the row.
let row1 = 0, row2 = 0, column1 = 0, column2 = 0;
let rowFixed1 = false, rowFixed2 = false, columnFixed1 = false, columnFixed2 = false;

function readPlaces(tokens: Reader, biff: number, two: boolean): void {
  const wide = biff === 12;
  row1 = wide ? tokens.u32() : tokens.u16();
  row2 = !two ? row1 : wide ? tokens.u32() : tokens.u16();
  column1 = biff < 8 ? tokens.u8() : tokens.u16();
  column2 = !two ? column1 : biff < 8 ? tokens.u8() : tokens.u16();
  const flags1 = biff < 8 ? row1 : column1, flags2 = biff < 8 ? row2 : column2;
  rowFixed1 = !(flags1 & 0x8000);
  rowFixed2 = !(flags2 & 0x8000);
  columnFixed1 = !(flags1 & 0x4000);
  columnFixed2 = !(flags2 & 0x4000);
  if (biff < 8) {
    row1 &= 0x3fff;
    row2 &= 0x3fff;
  } else {
    column1 &= 0x3fff;
    column2 &= 0x3fff;
  }
}

const rowsOf = (biff: number): number => (biff === 12 ? MAX_ROWS : biff === 8 ? 0x10000 : 0x4000);
const columnsOf = (biff: number): number => (biff === 12 ? MAX_COLUMNS : 0x100);

// A distance, which wraps around the edges of the sheet, from the cell.
function moved(distance: number, from: number, limit: number, wraps: boolean, limitNow: number): number {
  const signed = (distance & (limit - 1)) >= limit / 2 ? (distance & (limit - 1)) - limit : distance & (limit - 1);
  const to = from + signed;
  return wraps ? to & (limit - 1) : (to + limitNow) % limitNow;
}

function move(biff: number, cell: Cell, wraps: boolean): void {
  const rows = rowsOf(biff), columns = columnsOf(biff);
  if (!rowFixed1) row1 = moved(row1, cell.row, rows, wraps, MAX_ROWS);
  if (!rowFixed2) row2 = moved(row2, cell.row, rows, wraps, MAX_ROWS);
  if (!columnFixed1) column1 = moved(column1, cell.column, columns, wraps, MAX_COLUMNS);
  if (!columnFixed2) column2 = moved(column2, cell.column, columns, wraps, MAX_COLUMNS);
}

const place = (row: number, rowFixed: boolean, at: number, columnFixed: boolean): string =>
  (columnFixed ? '$' : '') + column(at) + (rowFixed ? '$' : '') + (row + 1);

function cellText(tokens: Reader, biff: number, from?: Cell, wraps = false): string {
  readPlaces(tokens, biff, false);
  if (from) move(biff, from, wraps);
  return place(row1, rowFixed1, column1, columnFixed1);
}

function areaText(tokens: Reader, biff: number, from?: Cell, wraps = false): string {
  readPlaces(tokens, biff, true);
  // Whole columns and rows go to the edges, wherever these are now.
  const whole = row1 === 0 && row2 === rowsOf(biff) - 1 && rowFixed1 === rowFixed2 ? 'columns'
    : column1 === 0 && column2 === columnsOf(biff) - 1 && columnFixed1 === columnFixed2 ? 'rows' : '';
  if (from) move(biff, from, wraps);
  if (whole === 'columns') return `${columnFixed1 ? '$' : ''}${column(column1)}:${columnFixed2 ? '$' : ''}${column(column2)}`;
  if (whole === 'rows') return `${rowFixed1 ? '$' : ''}${row1 + 1}:${rowFixed2 ? '$' : ''}${row2 + 1}`;
  return `${place(row1, rowFixed1, column1, columnFixed1)}:${place(row2, rowFixed2, column2, columnFixed2)}`;
}

function skipAreas(extra: Reader, biff: number): void {
  if (biff === 12) extra.skip(extra.u32() * 16);
  else extra.skip(extra.u16() * (biff === 8 ? 8 : 6));
}

// Excel 97 to 2003 let labels in cells stand for the column below or the row beside them. A value from a column is the
// one in the formula's own row. For a whole column or row, the area it stands for comes as the next token.
function labelPlace(kind: number, tokens: Reader, extra: Reader, cell: Cell): string | undefined {
  const isRow = kind === 0x02 || kind === 0x06, isColumn = kind === 0x03 || kind === 0x07;
  const row = tokens.u16(), at = tokens.u16(), fixed = !(at & 0x4000);
  if (kind === 0x0d || kind === 0x0e || kind === 0x0b || kind === 0x0f) { // labels of several cells
    const count = extra.u32() & 0x3fffffff;
    extra.skip(count * 4);
    return kind === 0x0b ? undefined : LOST;
  }
  if (isRow) return place(row, fixed, cell.column, false);
  if (isColumn) return place(cell.row, false, at & 0x3fff, fixed);
  return kind === 0x0a ? undefined : '#NAME?'; // a label with its area; one that was deleted
}

// ---- arrays ----

function arrayText(extra: Reader, biff: number, links: Links): string {
  let columns: number, rows: number;
  if (biff === 12) {
    rows = extra.u32();
    columns = extra.u32();
  } else {
    columns = extra.u8();
    rows = extra.u16();
    if (biff === 8) { columns++; rows++; } else if (!columns) columns = 256;
  }
  if (!columns || rows * columns > extra.left) throw new RangeError('An array is larger than its values');
  const lines: string[] = [];
  for (let row = 0; row < rows; row++) {
    const line: string[] = [];
    for (let i = 0; i < columns; i++) line.push(constantIn(extra, biff, links));
    lines.push(line.join(','));
  }
  return `{${lines.join(';')}}`;
}

function constantIn(extra: Reader, biff: number, links: Links): string {
  const type = extra.u8();
  if (biff === 12) {
    if (type === 0) return constantText(extra.f64());
    if (type === 1) return constantText(extra.utf16(extra.u16()));
    if (type === 2) return constantText(extra.u8() !== 0);
    const code = extra.u8();
    extra.skip(3);
    return constantText(cellError(code));
  }
  if (type === 1) return constantText(extra.f64());
  if (type === 2) return constantText(biff === 8 ? wideText(extra) : links.text(extra));
  const code = extra.u8();
  extra.skip(7);
  return type === 4 ? constantText(code !== 0) : type === 16 ? constantText(cellError(code)) : '""';
}

// Excel 97's text with a length of two bytes. (In tokens the length has one.)
function wideText(reader: Reader): string {
  const count = reader.u16();
  return reader.u8() & 1 ? reader.utf16(count) : reader.latin(count);
}
