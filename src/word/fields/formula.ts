// The formulas of = fields (§17.16.3): numbers, bookmarks, functions, and the cells of the table a field is in or of one
// with a bookmark. What goes wrong is said as Word says it.
import { entryOf } from '../../core/entries.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Table } from '../model.ts';
import { parseNumber, type Locale } from './pictures.ts';

export interface FormulaContext {
  readonly locale: Locale;
  readonly separator: string;              // between arguments: ',' or ';'
  readonly cell?: { readonly table: Table; readonly row: number; readonly cell: number };
  bookmark(name: string): string | undefined; // what it says
  table(name: string): Table | undefined;  // the one with a bookmark in it
  textOf(content: RichText): string;       // of a cell
}

export class FormulaError extends Error {
  override name = 'FormulaError';
}

// A result looks like the numbers it is made of: with as many decimals at most as the one with the most of them, or two if
// none has any, and with separated thousands if one of them has.
export interface Outcome { readonly value: number; readonly decimals: number; readonly grouped: boolean }

export function evaluate(formula: string, context: FormulaContext): Outcome {
  const parser = new Parser(formula, context), value = parser.all();
  return { value, decimals: parser.decimals || 2, grouped: parser.grouped };
}

// Longest first.
const OPERATORS: readonly (readonly string[])[] = [['<>', '<=', '>=', '=', '<', '>'], ['+', '-'], ['*', '/'], ['^']];
const OPERATIONS: Readonly<Record<string, (a: number, b: number) => number>> = {
  '=': (a, b) => Number(a === b), '<>': (a, b) => Number(a !== b), '<': (a, b) => Number(a < b), '<=': (a, b) => Number(a <= b), '>': (a, b) => Number(a > b), '>=': (a, b) => Number(a >= b),
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '^': (a, b) => a ** b,
  '/': (a, b) => (b === 0 ? fail('!Zero Divide') : a / b),
};
const fail = (message: string): never => { throw new FormulaError(message); };

const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);
const FUNCTIONS: Readonly<Record<string, (values: readonly number[]) => number>> = {
  ABS: ([x = 0]) => Math.abs(x),
  AND: ([x = 0, y = 0]) => Number(!!x && !!y),
  AVERAGE: (all) => (all.length ? sum(all) / all.length : fail('!Zero Divide')),
  COUNT: (all) => all.length,
  IF: ([test = 0, yes = 0, no = 0]) => (test ? yes : no),
  INT: ([x = 0]) => Math.trunc(x),
  MAX: (all) => all.reduce((a, b) => Math.max(a, b), all[0] ?? 0),
  MIN: (all) => all.reduce((a, b) => Math.min(a, b), all[0] ?? 0),
  MOD: ([x = 0, y = 0]) => (y === 0 ? fail('!Zero Divide') : x % y),
  NOT: ([x = 0]) => Number(!x),
  OR: ([x = 0, y = 0]) => Number(!!x || !!y),
  PRODUCT: (all) => all.reduce((a, b) => a * b, 1),
  ROUND: ([x = 0, places = 0]) => {
    const factor = 10 ** Math.floor(places);
    return Math.round(Math.abs(x) * factor + 1e-9) / factor * Math.sign(x);
  },
  SIGN: ([x = 0]) => Math.sign(x),
  SUM: sum,
};
const DIRECTIONS: ReadonlySet<string> = new Set(['ABOVE', 'BELOW', 'LEFT', 'RIGHT']);
const CELL = /^(?:([A-Z]{1,2})(\d{1,5})|R(\d{1,5})(?:C(\d{1,5}))?|C(\d{1,5}))$/i;
const DEEPEST = 100;

class Parser {
  readonly #text: string;
  readonly #context: FormulaContext;
  decimals = 0;
  grouped = false;
  #at = 0;
  #depth = 0;

  constructor(text: string, context: FormulaContext) {
    this.#text = text;
    this.#context = context;
  }

  all(): number {
    const value = this.#expression();
    this.#space();
    if (this.#at === this.#text.length) return value;
    return /[\p{L}\p{N}]/u.test(this.#text[this.#at]!) ? fail('!Missing Operator') : this.#stuck();
  }

  // It cannot go on with what comes next.
  #stuck(): never {
    const next = this.#match(/^(?:[\p{L}\p{N}_]+|.)/u);
    return fail(next ? `!Syntax Error, ${next}` : '!Syntax Error');
  }

  #number(text: string): number | undefined {
    const { decimal, group } = this.#context.locale, value = parseNumber(text, this.#context.locale);
    if (value !== undefined) this.#seen(text.split(decimal)[1]?.match(/^\d*/)![0].length ?? 0, new RegExp(`\\d\\${group}\\d{3}`).test(text));
    return value;
  }
  #seen(decimals: number, grouped: boolean): void {
    this.decimals = Math.max(this.decimals, decimals);
    this.grouped ||= grouped;
  }

  #space(): void {
    while (/\s/.test(this.#text[this.#at] ?? '')) this.#at++;
  }
  #takes(...wanted: readonly string[]): string | undefined {
    this.#space();
    const found = wanted.find((text) => this.#text.startsWith(text, this.#at));
    if (found) this.#at += found.length;
    return found;
  }
  #match(pattern: RegExp): string | undefined {
    this.#space();
    const found = pattern.exec(this.#text.slice(this.#at))?.[0];
    if (found) this.#at += found.length;
    return found;
  }

  #expression(level = 0): number {
    if (level === OPERATORS.length) return this.#operand();
    if (++this.#depth > DEEPEST * OPERATORS.length) return fail('!Syntax Error');
    let left = this.#expression(level + 1);
    for (let operator; (operator = this.#takes(...OPERATORS[level]!)); ) left = entryOf(OPERATIONS, operator)!(left, this.#expression(level + 1));
    this.#depth--;
    return left;
  }

  #operand(): number {
    if (this.#takes('-')) return -this.#operand();
    if (this.#takes('+')) return this.#operand();
    let value: number;
    if (this.#takes('(')) {
      value = this.#expression();
      if (!this.#takes(')')) return this.#stuck();
    } else value = this.#constant() ?? this.#name();
    while (this.#takes('%')) value /= 100;
    return value;
  }

  #constant(): number | undefined {
    const { decimal, group } = this.#context.locale, point = decimal === '.' ? '\\.' : decimal;
    this.#match(/^[$€£¥]/);
    const digits = this.#match(new RegExp(`^(?:\\d+(?:${point}\\d*)?|${point}\\d+)`));
    if (digits === undefined) return undefined;
    // Thousands, unless what is between them is what separates arguments here.
    let text = digits;
    if (group !== this.#context.separator || !this.#inFunction) {
      const escaped = group === '.' ? '\\.' : group;
      while (!text.includes(decimal)) {
        const more = new RegExp(`^${escaped}\\d{3}(?!\\d)(?:${point}\\d*)?`).exec(this.#text.slice(this.#at))?.[0];
        if (!more) break;
        this.#at += more.length;
        text += more.slice(group.length);
        this.#seen(0, true);
      }
    }
    this.#seen(text.split(decimal)[1]?.length ?? 0, false);
    return Number(text.replace(decimal, '.'));
  }
  #inFunction = 0;

  // A function, a cell or a bookmark.
  #name(): number {
    const name = this.#match(/^[\p{L}_][\p{L}\p{N}_]*/u);
    if (!name) return this.#at < this.#text.trimEnd().length ? this.#stuck() : fail('!Unexpected End of Formula');
    const key = name.toUpperCase();
    if (key === 'TRUE') return 1;
    if (key === 'FALSE') return 0;
    if ((entryOf(FUNCTIONS, key) ?? key === 'DEFINED') && this.#takes('(')) {
      this.#inFunction++;
      const value = key === 'DEFINED' ? this.#defined() : entryOf(FUNCTIONS, key)!(this.#list());
      this.#inFunction--;
      return value;
    }
    const table = this.#context.table(name), range = table && this.#match(/^[A-Z]{1,2}\d+/i);
    if (table && range) return this.#cells(table, range)[0] ?? 0;
    const said = this.#context.bookmark(name);
    if (said !== undefined) return this.#valueOf(said);
    if (CELL.test(name) && this.#context.cell) return this.#cells(this.#context.cell.table, name)[0] ?? 0;
    if (this.#takes('(')) return this.#stuck(); // no function of that name
    return fail(`!Undefined Bookmark, ${name.toUpperCase()}`);
  }

  // What a bookmark holds may be a formula again.
  #valueOf(text: string): number {
    if (/^[\s\d+*/^().-]+$/.test(text) && text.trim()) {
      try {
        return new Parser(text, this.#context).all();
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
      }
    }
    return this.#number(text) ?? 0;
  }

  // Whether there is a value in the brackets.
  #defined(): number {
    const start = this.#at;
    try {
      this.#expression();
      if (this.#takes(')')) return 1;
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
    }
    const end = this.#text.indexOf(')', start);
    this.#at = end < 0 ? this.#text.length : end + 1;
    return 0;
  }

  #list(): number[] {
    const values: number[] = [];
    if (this.#takes(')')) return values;
    do values.push(...this.#argument());
    while (this.#takes(this.#context.separator, ...(this.#context.separator === ',' ? [] : [';'])));
    return this.#takes(')') ? values : this.#stuck();
  }

  // Cells, several of which count as so many values, or an expression.
  #argument(): number[] {
    this.#space();
    const start = this.#at, { cell } = this.#context;
    let name = this.#match(/^[\p{L}_][\p{L}\p{N}_]*/u), table = cell?.table;
    if (name && DIRECTIONS.has(name.toUpperCase())) return cell ? this.#towards(name.toUpperCase()) : fail('!The Formula Not In Table');
    const marked = name === undefined ? undefined : this.#context.table(name);
    if (marked) {
      const own = this.#match(/^\[?[A-Z]{1,2}\d+/i)?.replace('[', '');
      if (own) [table, name] = [marked, own];
    }
    const from = name ?? this.#match(/^\d+(?=\s*:)/), to = from && this.#takes(':') ? this.#match(/^[A-Z]*\d*/i) : undefined;
    if (table && from && (to || CELL.test(from))) {
      const values = this.#cells(table, from, to || undefined);
      this.#takes(']');
      this.#space();
      if ([')', this.#context.separator, ';'].includes(this.#text[this.#at] ?? ')')) return values;
    }
    this.#at = start;
    return [this.#expression()];
  }

  // ---- cells ----

  // The cells from one to another, whole rows ('2:2', 'R2') or columns ('B:B', 'C2').
  #cells(table: Table, from: string, to = from): number[] {
    const a = placeOf(from), b = placeOf(to), values: number[] = [];
    if (!a || !b) return fail('!Syntax Error');
    const [top, bottom] = [Math.min(a.row ?? 0, b.row ?? 0), Math.max(a.row ?? Infinity, b.row ?? Infinity)];
    const [left, right] = [Math.min(a.column ?? 0, b.column ?? 0), Math.max(a.column ?? Infinity, b.column ?? Infinity)];
    if ((a.row ?? 0) >= table.rows.length) return fail(`!${from.toUpperCase()} Is Not In Table`);
    for (const row of table.rows.slice(top, bottom === Infinity ? undefined : bottom + 1)) {
      for (const { content } of row.cells.slice(left, right === Infinity ? undefined : right + 1)) {
        const value = this.#number(this.#context.textOf(content));
        if (value !== undefined) values.push(value);
      }
    }
    return values;
  }

  // The cells on one side of the field's own, up to the first without a number. Empty ones next to it are passed over.
  #towards(direction: string): number[] {
    const { table, row, cell } = this.#context.cell!, values: number[] = [];
    const [down, across] = direction === 'ABOVE' ? [-1, 0] : direction === 'BELOW' ? [1, 0] : direction === 'LEFT' ? [0, -1] : [0, 1];
    const column = columnOf(table, row, cell);
    for (let r = row + down, c = cell + across; r >= 0 && r < table.rows.length && c >= 0; r += down, c += across) {
      const { cells } = table.rows[r]!, found = across ? cells[c] : cells[cellAt(table, r, column)];
      const text = found && this.#context.textOf(found.content).trim();
      if (!text && !values.length) continue;
      const value = text ? this.#number(text) : undefined;
      if (value === undefined) break;
      values.push(value);
    }
    return values;
  }
}

function placeOf(name: string): { readonly row?: number; readonly column?: number } | undefined {
  const [, letters, number, row, column, only] = CELL.exec(name) ?? [];
  if (letters !== undefined) return { row: Number(number) - 1, column: [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 };
  if (row !== undefined) return { row: Number(row) - 1, ...(column !== undefined && { column: Number(column) - 1 }) };
  if (only !== undefined) return { column: Number(only) - 1 };
  if (/^\d+$/.test(name)) return { row: Number(name) - 1 };
  return /^[A-Z]{1,2}$/i.test(name) ? { column: placeOf(`${name}1`)!.column! } : undefined;
}

// Cells stand above each other by the grid, which merged ones take several columns of.
function columnOf(table: Table, row: number, cell: number): number {
  const { props, cells } = table.rows[row]!;
  return cells.slice(0, cell).reduce((sum, { props: { span = 1 } }) => sum + span, props.columnsBefore ?? 0);
}
function cellAt(table: Table, row: number, column: number): number {
  const { props, cells } = table.rows[row]!;
  let at = props.columnsBefore ?? 0;
  return cells.findIndex(({ props: { span = 1 } }) => (at += span) > column);
}
