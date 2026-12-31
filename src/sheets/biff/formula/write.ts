// From a formula's tree to tokens. Operands come first, then what joins them. Besides its number, a token of an operand
// says what is made of it: a reference (R), the one value of it that belongs to the formula's cell (V) or all values (A).
// That follows from what the function around it wants, and from whether the formula as a whole gives an array.
import { MAX_COLUMNS, MAX_ROWS } from '../../grid.ts';
import { tryParse } from '../../formula/parse.ts';
import type { AreaNode, BinaryOperator, CallNode, Constant, NameNode, Node, Spaces, TableNode } from '../../formula/ast.ts';
import { scanPrefix, type SheetPrefix } from '../../refs.ts';
import { isLatin } from '../../../core/ole/biff/text.ts';
import { Writer } from '../../../core/ole/biff/bytes.ts';
import {
  argumentClass, arrayClass, CHOOSE, COMMAND, type FunctionInfo, functionByName, IF, isNewer, newerArgument, newerResult, resultClass, SUM, type TokenClass,
  USER_DEFINED, VOLATILE,
} from '../functions.ts';
import { errorCode } from '../../../core/ole/biff/values.ts';
import type { Cell } from './read.ts';

// Where the things that formulas call by name are in the lists of the file.
export interface Targets {
  readonly biff: 8 | 12;
  sheet(prefix: SheetPrefix): number | undefined;  // undefined: there is none of that name
  name(node: NameNode): NameTarget | FieldTarget | Node; // a node: what stands for the name
  addIn(name: string): NameTarget;                 // a function without a number
  number(name: string): FunctionInfo | undefined;  // one that has a number in this format
  table(node: TableNode, here: Cell | undefined): Node | ListTarget;
}
export interface NameTarget {
  readonly sheet?: number;                 // the list it is in, if not the workbook's own
  readonly index: number;
}
export interface FieldTarget {             // of a pivot table, by its place in the list that is with the formula
  readonly field: number;
}
export interface ListTarget {              // a table that is known by its number
  readonly sheet: number;
  readonly list: number;
  readonly rows: number;
  readonly from?: number;
  readonly to?: number;
}

export interface Tokens {
  readonly tokens: Uint8Array;
  readonly extra: Uint8Array;              // what array constants hold, behind the tokens
}

export interface WriteFormulaOptions {
  readonly as: TokenClass;                 // what the formula gives. A cell's V, an array formula's A, a name's R
  readonly array?: boolean;                // it calculates with whole ranges
  readonly relativeTo?: Cell;              // what is relative is written as the distance from here
  readonly here?: Cell;                    // the formula's own cell
}

export class CannotWrite extends Error {
  override name = 'CannotWrite';
}

const BINARY: Readonly<Record<BinaryOperator, number>> = {
  '+': 0x03, '-': 0x04, '*': 0x05, '/': 0x06, '^': 0x07, '&': 0x08, '<': 0x09, '<=': 0x0a, '=': 0x0b, '>=': 0x0c, '>': 0x0d,
  '<>': 0x0e, ' ': 0x0f, ',': 0x10, ':': 0x11,
};
const FIELD = 0x1d, TABLE = 0x19;           // what can come behind LIST
const PARENTHESES = 0x15, MISSING = 0x16, TEXT = 0x17, LIST = 0x18, CONTROL = 0x19, ERROR = 0x1c, LOGICAL = 0x1d, INTEGER = 0x1e;
const NUMBER = 0x1f;
const PREFIXES = /^(?:_XL\w+\.)+/;
const ARRAY = 0x20, FIXED_CALL = 0x21, CALL = 0x22, NAME = 0x23, REF = 0x24, MEMORY = 0x29, REF_ERROR = 0x2a, REF_NEAR = 0x2c;
const OTHER_NAME = 0x39, REF_3D = 0x3a, REF_ERROR_3D = 0x3c;
const AREA = 1;                            // added to a reference's token if it is to more than a cell
const CLASS: Readonly<Record<TokenClass, number>> = { R: 0, V: 0x20, A: 0x40 };
const SEMI = 0x01, IF_JUMP = 0x02, CHOICES = 0x04, GOTO = 0x08, ONE_SUM = 0x10, SPACE = 0x40;
const CALL_SIZE = 4;

// The white space behind an expression is that behind the last thing in it.
const behind = (node: Node | undefined): string | undefined =>
  node?.after ?? (node?.type === 'binary' ? behind(node.right) : node?.type === 'unary' ? behind(node.operand) : undefined);

// And that in front of one is in front of the first thing in it.
function toFirst(node: Node): Node {
  if (!node.before) return node;
  const { before, ...rest } = node, front = (first: Node): Node => toFirst({ ...first, before: before + (first.before ?? '') });
  if (rest.type === 'binary') return { ...rest, left: front(rest.left) };
  return rest.type === 'postfix' && rest.operator !== '#' ? { ...rest, operand: front(rest.operand) } : node;
}

export function writeFormula(node: Node, targets: Targets, options: WriteFormulaOptions): Tokens {
  const writer = new FormulaWriter(targets, options);
  return writer.write(node);
}

class FormulaWriter {
  readonly #out = new Writer(64);
  readonly #extra = new Writer(16);
  readonly #targets: Targets;
  readonly #options: WriteFormulaOptions;
  readonly #wide: boolean;
  #takesArrays: boolean;                    // whether any function around what is written takes an array there

  constructor(targets: Targets, options: WriteFormulaOptions) {
    this.#targets = targets;
    this.#options = options;
    this.#wide = targets.biff === 12;
    // Array entry affects references, but a constant still has class V
    // until an enclosing function takes arrays. A defined name uses A.
    this.#takesArrays = options.as === 'R';
  }

  write(node: Node): Tokens {
    if (isVolatile(node)) this.#control(SEMI, 0);
    this.#node(node, this.#options.as, this.#options.array ?? false);
    return { tokens: this.#out.copy(), extra: this.#extra.copy() };
  }

  #control(kind: number, value: number): void {
    this.#out.u8(CONTROL).u8(kind).u16(value);
  }

  // White space, in front of the token that is written next.
  #spaces(text: string | undefined, where: 0 | 2 | 4 = 0): void {
    for (const [run] of text?.matchAll(/ +|[\r\n]+/g) ?? []) {
      this.#control(SPACE, (run[0] === ' ' ? where : where + 1) | (Math.min(run.length, 255) << 8));
    }
  }

  // `wanted` is what is asked for here, and `array` whether a value means all values.
  #node(given: Node, wanted: TokenClass, array: boolean): void {
    const node = toFirst(given);
    const out = this.#out, kind = wanted === 'V' && array ? 'A' : wanted;
    switch (node.type) {
      case 'number':
        this.#spaces(node.before);
        if (Number.isInteger(node.value) && node.value >= 0 && node.value < 0x10000) out.u8(INTEGER).u16(node.value);
        else out.u8(NUMBER).f64(node.value);
        return;
      case 'text':
        this.#spaces(node.before);
        out.u8(TEXT);
        this.#text(node.value);
        return;
      case 'logical':
        this.#spaces(node.before);
        out.u8(LOGICAL).u8(node.value ? 1 : 0);
        return;
      case 'error': this.#spaces(node.before); this.#error(node.value, node.text, kind); return;
      case 'missing': this.#spaces(node.before); out.u8(MISSING); return;
      case 'array': this.#spaces(node.before); this.#array(node.rows, this.#takesArrays ? 'A' : 'V'); return;
      case 'area': this.#spaces(node.before); this.#area(node, kind); return;
      case 'name': {
        const found = this.#targets.name(node);
        if ('type' in found) return this.#node({ ...found, ...(node.before && { before: node.before }) }, wanted, array);
        this.#spaces(node.before);
        if ('field' in found) out.u8(LIST).u8(FIELD).u32(found.field);
        else this.#name(found, kind);
        return;
      }
      case 'table': this.#spaces(node.before); this.#table(node, kind); return;
      case 'unary':
        if (node.operator === '@') {
          return this.#call({
            type: 'call', name: 'SINGLE', prefix: '_xlfn.', args: [node.operand], ...(node.before && { before: node.before }),
          }, wanted, array);
        }
        this.#node(node.operand, 'V', array || kind === 'A');
        this.#spaces(node.before);
        out.u8(node.operator === '-' ? 0x13 : 0x12);
        return;
      case 'postfix':
        if (node.operator === '#') {
          return this.#call({
            type: 'call', name: 'ANCHORARRAY', prefix: '_xlfn.', args: [node.operand],
            ...(node.before && { before: node.before }),
          }, wanted, array);
        }
        this.#node(node.operand, 'V', array || kind === 'A');
        this.#spaces(behind(node.operand));
        out.u8(0x14);
        return;
      case 'binary':
        if (node.operator === ':' || node.operator === ' ' || node.operator === ',') return this.#references(node, kind);
        this.#node(node.left, 'V', array || kind === 'A');
        this.#node(node.right, 'V', array || kind === 'A');
        this.#spaces(behind(node.left));
        out.u8(BINARY[node.operator]);
        return;
      case 'parentheses':
        this.#node(node.inner, wanted, array);
        this.#spaces(node.before, 2);
        this.#spaces(behind(node.inner), 4);
        out.u8(PARENTHESES);
        return;
      case 'call': this.#call(node, wanted, array);
    }
  }

  // Places joined by operators. In front stands how long the tokens are that find out which.
  #references(node: Node & { type: 'binary' }, kind: TokenClass): void {
    const out = this.#out;
    out.u8(MEMORY + CLASS[kind]);
    const at = out.length;
    out.u16(0);
    this.#joined(node);
    out.setU16(at, out.length - at - 2);
  }

  #joined(given: Node): void {
    const node = toFirst(given);
    if (node.type !== 'binary') return this.#node(node, 'R', false);
    this.#joined(node.left);
    this.#joined(node.right);
    this.#spaces(behind(node.left));
    this.#out.u8(BINARY[node.operator]);
  }

  #call(node: CallNode & Spaces, wanted: TokenClass, array: boolean): void {
    const lost = node.callee?.type === 'error' && node.callee.value === '#REF!';
    if (node.name === undefined && !lost) throw new CannotWrite('A function that is the result of another');
    const out = this.#out, name = node.name ?? '#REF!', info = this.#targets.number(name.toUpperCase()), { args } = node;
    const last = args.at(-1);
    if (!info || args.length < info.min || args.length > info.max) { // a name, given to a function that calls it
      // Some have a number in another version of the format; the table with the numbers knows what they take.
      const plain = name.toUpperCase().replace(PREFIXES, ''), known = isNewer(plain) ? undefined : functionByName(plain);
      const numbered = known && known.number < COMMAND ? known : undefined;
      const kind = given(numbered ? resultClass(plain) : newerResult(plain), wanted, array);
      if (lost) this.#error('#REF!', undefined, 'R');
      else this.#name(this.#targets.addIn(`${node.prefix ?? ''}${name}`), 'R');
      args.forEach((arg, i) => {
        const type = numbered ? argumentClass(numbered, i) : newerArgument(plain, i);
        this.#argument(arg, type, type === 'A' || array || kind === 'A', arrayClass(plain, i));
      });
      this.#spaces(behind(last) ?? node.inside, 4);
      this.#spaces(node.before);
      out.u8(CALL + CLASS[kind]).u8(args.length + 1).u16(USER_DEFINED);
      return;
    }
    const kind = given(resultClass(info.name), wanted, array);
    const inArray = array || kind === 'A';
    const argument = (index: number): void => {
      const type = argumentClass(info, index);
      this.#argument(args[index]!, type, type === 'A' || inArray, info.number === IF || info.number === CHOOSE ? 'A' : arrayClass(info.name, index));
    };
    if (info.number === SUM && args.length === 1 && last!.type !== 'missing') {
      argument(0);
      this.#spaces(behind(last) ?? node.inside, 4);
      this.#spaces(node.before);
      this.#control(ONE_SUM, 0);
      return;
    }
    if (info.number === IF) this.#if(args, argument);
    else if (info.number === CHOOSE) this.#choose(args, argument);
    else for (let i = 0; i < args.length; i++) argument(i);
    this.#spaces(behind(last) ?? node.inside, 4);
    this.#spaces(node.before);
    if (info.min === info.max) out.u8(FIXED_CALL + CLASS[kind]).u16(info.number);
    else out.u8(CALL + CLASS[kind]).u8(args.length).u16(info.number);
  }

  #argument(node: Node, type: TokenClass, array: boolean, ofArrays = type): void {
    const before = this.#takesArrays;
    this.#takesArrays ||= ofArrays !== 'V';
    this.#node(node, type, array);
    this.#takesArrays = before;
  }

  // Each choice ends with a jump behind the function, and the condition says how far it is to the second.
  #if(args: readonly Node[], argument: (index: number) => void): void {
    const out = this.#out, jumps: number[] = [];
    argument(0);
    this.#control(IF_JUMP, 0);
    const start = out.length;
    for (let i = 1; i < args.length; i++) {
      argument(i);
      this.#control(GOTO, 0);
      jumps.push(out.length);
      if (i === 1) out.setU16(start - 2, out.length - start);
    }
    for (const at of jumps) out.setU16(at - 2, out.length + CALL_SIZE - at - 1);
  }

  #choose(args: readonly Node[], argument: (index: number) => void): void {
    const out = this.#out, jumps: number[] = [], count = args.length - 1;
    argument(0);
    this.#control(CHOICES, count);
    const table = out.length;
    out.zeros((count + 1) * 2);
    for (let i = 1; i <= count; i++) {
      out.setU16(table + (i - 1) * 2, out.length - table);
      argument(i);
      this.#control(GOTO, 0);
      jumps.push(out.length);
    }
    out.setU16(table + count * 2, out.length - table);
    for (const at of jumps) out.setU16(at - 2, out.length + CALL_SIZE - at - 1);
  }

  #name({ sheet, index }: NameTarget, kind: TokenClass): void {
    const out = this.#out;
    if (sheet === undefined) out.u8(NAME + CLASS[kind]).u32(index);
    else out.u8(OTHER_NAME + CLASS[kind]).u16(sheet).u32(index);
  }

  #table(node: TableNode, kind: TokenClass): void {
    const found = this.#targets.table(node, this.#options.here);
    if ('type' in found) return this.#node(found, kind, false);
    const { sheet, list, rows, from, to } = found;
    const columns = from === undefined ? 0 : to === undefined ? 1 : 2, value = { R: 0, V: 1, A: 2 }[kind];
    this.#out.u8(LIST).u8(TABLE).u16(sheet).u16(columns | (rows << 2) | (value << 10)).u32(list).u16(from ?? 0).u16(to ?? from
      ?? 0);
  }

  #error(error: Parameters<typeof errorCode>[0], text: string | undefined, kind: TokenClass): void {
    const out = this.#out, prefix = text?.endsWith('!#REF!') ? scanPrefix(text, 0) : undefined;
    const sheet = prefix && this.#sheet(prefix.sheet);
    const place = error === '#REF!' && text?.startsWith(error) ? tryParse(text.slice(error.length)) : undefined;
    if (error !== '#REF!') out.u8(ERROR).u8(errorCode(error));
    // the sheet is gone, but not where on it
    else if (place?.type === 'area') this.#area({ ...place, sheet: { sheet: error } }, kind);
    else if (sheet === undefined) out.u8(REF_ERROR + CLASS[kind]).zeros(this.#wide ? 6 : 4);
    else out.u8(REF_ERROR_3D + CLASS[kind]).u16(sheet).zeros(this.#wide ? 6 : 4);
  }

  #sheet(prefix: SheetPrefix): number | undefined {
    return this.#targets.sheet(prefix);
  }

  #area({ from, to, sheet: prefix, whole }: AreaNode, kind: TokenClass): void {
    const sheet = prefix?.sheet === undefined && prefix?.book === undefined ? undefined : prefix; // '!A1' is a place without a sheet
    const out = this.#out, wide = this.#wide, rows = wide ? MAX_ROWS : 0x10000, columns = wide ? MAX_COLUMNS : 0x100;
    const place = sheet && this.#sheet(sheet), several = to ? AREA : 0, cells = to ? [from, to] : [from];
    if (sheet && place === undefined) return void out.u8(REF_ERROR + several + CLASS[kind]).zeros((wide ? 6 : 4) * cells.length);
    const { as, relativeTo } = this.#options, isName = as === 'R' && !relativeTo;
    // In names what is relative is a distance, also on other sheets: at the end of the sheet are those that go up or left.
    const isUp = isName && !from.fixedRow && from.row >= MAX_ROWS - rows / 2, isLeft = isName && !from.fixedColumn && from.column >= MAX_COLUMNS - columns / 2;
    if ((from.row >= rows && !isUp) || (from.column >= columns && !isLeft)) throw new CannotWrite('A cell that this format has no place for');
    const base = isUp || isLeft ? { row: 0, column: 0 } : place === undefined ? relativeTo : undefined;
    // Whole columns begin in the first row wherever the formula is, and whole rows in the first column.
    const isFixedRow = (cell: AreaNode['from']): boolean => cell.fixedRow === true || whole === 'columns';
    const isFixedColumn = (cell: AreaNode['from']): boolean => cell.fixedColumn === true || whole === 'rows';
    out.u8((place !== undefined ? REF_3D : base ? REF_NEAR : REF) + several + CLASS[kind]);
    if (place !== undefined) out.u16(place);
    for (const cell of cells) {
      const row = base && !isFixedRow(cell) ? (cell.row - base.row) & (rows - 1) : Math.min(cell.row, rows - 1);
      if (wide) out.u32(row);
      else out.u16(row);
    }
    for (const cell of cells) {
      const column = base && !isFixedColumn(cell) ? (cell.column - base.column) & (columns - 1)
        : Math.min(cell.column, columns - 1);
      out.u16(column | (isFixedColumn(cell) ? 0 : 0x4000) | (isFixedRow(cell) ? 0 : 0x8000));
    }
  }

  // Excel takes the first value of one that is a value, and gives #VALUE! for one that is not where it takes no arrays.
  #array(rows: readonly (readonly Constant[])[], kind: TokenClass): void {
    const extra = this.#extra, columns = rows[0]!.length;
    this.#out.u8(ARRAY + CLASS[kind]).zeros(this.#wide ? 14 : 7);
    if (this.#wide) extra.u32(rows.length).u32(columns);
    else extra.u8(columns - 1).u16(rows.length - 1);
    for (const line of rows) for (let i = 0; i < columns; i++) this.#constant(line[i] ?? '');
  }

  #constant(value: Constant): void {
    const extra = this.#extra, wide = this.#wide;
    if (typeof value === 'number') extra.u8(wide ? 0 : 1).f64(value);
    else if (typeof value === 'string') {
      extra.u8(wide ? 1 : 2).u16(value.length);
      if (!wide) extra.u8(1);
      extra.utf16(value);
    } else if (typeof value === 'boolean') wide ? extra.u8(2).u8(value ? 1 : 0) : extra.u8(4).u8(value ? 1 : 0).zeros(7);
    else extra.u8(wide ? 4 : 16).u8(errorCode(value.error)).zeros(wide ? 3 : 7);
  }

  #text(text: string): void {
    if (text.length > 255) throw new CannotWrite('A text of more than 255 characters');
    if (this.#wide) this.#out.u16(text.length).utf16(text);
    else if (isLatin(text)) this.#out.u8(text.length).u8(0).latin(text);
    else this.#out.u8(text.length).u8(1).utf16(text);
  }
}

function isVolatile(node: Node): boolean {
  switch (node.type) {
    case 'unary': case 'postfix': return isVolatile(node.operand);
    case 'binary': return isVolatile(node.left) || isVolatile(node.right);
    case 'parentheses': return isVolatile(node.inner);
    case 'call': return VOLATILE.has(node.name?.toUpperCase() ?? '') || node.args.some(isVolatile);
    default: return false;
  }
}

// Whether a number is one that this version of Excel knows.
export const numberIn = (biff: 8 | 12, name: string, isMacro = false): FunctionInfo | undefined => {
  const info = functionByName(name);
  if (info && info.number >= COMMAND && !isMacro && isNewer(name)) return undefined; // FILTER is not the command here
  return info && (biff === 12 || info.number < 380 || info.number >= COMMAND) ? info : undefined;
};

// What a function is asked to give, by what it can and what is wanted where it stands.
const given = (gives: TokenClass, wanted: TokenClass, array: boolean): TokenClass =>
  (wanted === 'V' ? (array ? 'A' : 'V') : wanted === 'A' ? 'A' : gives === 'R' ? 'R' : gives === 'A' || array ? 'A' : 'V');
