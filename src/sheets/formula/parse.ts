// From text to tree. From tight to loose: `:`, a space (what two ranges share), `,` (both, only within parentheses), signs,
// %, ^, * and /, + and -, &, comparisons. A sign binds tighter than ^, so -2^2 is 4. All of them go from left to right.
import { entryOf } from '../../core/entries.ts';
import type { ErrorCode } from '../model.ts';
import { parseArea, scanPrefix, type SheetPrefix } from '../refs.ts';
import type { BinaryOperator, CallNode, Constant, Node, TableNode, TablePart } from './ast.ts';
import { bracketsEnd, tokenize, type Token, type TokenizeOptions } from './tokens.ts';
import { numberOf } from './input.ts';
import { isTooMuch } from './values.ts';

export class FormulaError extends Error {
  override name = 'FormulaError';
  readonly at: number;                     // where in the text

  constructor(message: string, at: number) {
    super(message);
    this.at = at;
  }
}

const SPILL = 10, UNION = 7, SIGN = 6, PERCENT = 5;
const POWERS: Readonly<Record<string, number>> = {
  ':': 9, ' ': 8, ',': UNION, '^': 4, '*': 3, '/': 3, '+': 2, '-': 2, '&': 1, '=': 0, '<>': 0, '<': 0, '<=': 0, '>': 0, '>=': 0,
};
// _xludf is part of the function's identity. Stripping it can call a built-in of the same name.
const PREFIX = /^(?:_xl(?:fn|ws|dudf|pm|op|eta)\.)+/i;

export function parse(formula: string, options?: TokenizeOptions): Node {
  return parseTokens(tokenize(formula.startsWith('=') ? formula.slice(1) : formula, options));
}
export function parseTokens(tokens: readonly Token[]): Node {
  try {
    return new Parser(tokens).all();
  } catch (problem) {
    throw isTooMuch(problem) ? new FormulaError('It is nested too deep', 0) : problem;
  }
}

export function tryParse(formula: string, options?: TokenizeOptions): Node | undefined {
  try {
    return parse(formula, options);
  } catch (problem) {
    if (problem instanceof FormulaError) return undefined;
    throw problem;
  }
}

class Parser {
  readonly #tokens: readonly Token[];
  #index = 0;

  constructor(tokens: readonly Token[]) {
    this.#tokens = tokens;
  }

  all(): Node {
    const node = this.#expression(0, true);
    if (this.#token) this.#fail(`'${this.#token.text}' is not expected here`);
    return node;
  }

  get #token(): Token | undefined {
    return this.#tokens[this.#index];
  }

  #is(type: Token['type'], text?: string): boolean {
    const token = this.#token;
    return token?.type === type && (text === undefined || token.text === text);
  }

  #expect(type: Token['type']): void {
    if (!this.#is(type)) this.#fail(`There is a ${type} missing`);
    this.#index++;
  }

  #fail(message: string): never {
    const last = this.#tokens.at(-1);
    throw new FormulaError(message, this.#token?.at ?? (last ? last.at + last.text.length : 0));
  }

  #finite(text: string): number {
    const value = numberOf(text);
    if (value === Infinity) {
      this.#index--;
      this.#fail('The number is too large');
    }
    return value;
  }

  #spaces(): string {
    return this.#is('space') ? this.#tokens[this.#index++]!.text : '';
  }

  // `union`: a comma joins places instead of ending the argument.
  #expression(least: number, union: boolean): Node {
    let left = this.#operand(union);
    for (;;) {
      const space = this.#spaces();
      const token = this.#token;
      if (space && least <= POWERS[' ']! && this.#startsReference() && isReference(left)) {
        const right = this.#expression(POWERS[' ']! + 1, union), at = Math.max(0, space.indexOf(' '));
        left = {
          type: 'binary', operator: ' ',
          left: at ? { ...left, after: (left.after ?? '') + space.slice(0, at) } : left,
          right: at + 1 < space.length ? { ...right, before: space.slice(at + 1) } : right,
        };
        continue;
      }
      if (space && least > POWERS[' ']! && this.#startsReference() && isReference(left)) { // the space is for the one who called
        this.#index--;
        return left;
      }
      if (space) left = { ...left, after: (left.after ?? '') + space };
      if (token?.type === 'operator' && (token.text === '%' || token.text === '#')) {
        if ((token.text === '%' ? PERCENT : SPILL) < least) return left;
        if (token.text === '#' && (left.type === 'postfix' || !isReference(left))) this.#fail('Only a place has something that spilled');
        this.#index++;
        left = { type: 'postfix', operator: token.text, operand: left };
        continue;
      }
      // A deleted user-defined function can still have arguments, as in #REF!(SUM(A1:A2)).
      if (token?.type === '(' && !space && (left.type === 'call' || left.type === 'parentheses' ||
        (left.type === 'error' && left.value === '#REF!' && !left.text))) {
        left = { type: 'call', callee: left, ...this.#args() };
        continue;
      }
      const power = token?.type === 'operator' ? entryOf(POWERS, token.text) : token?.type === ',' && union ? UNION : undefined;
      if (power === undefined || power < least) return left;
      this.#index++;
      left = { type: 'binary', operator: token!.text as BinaryOperator, left, right: this.#expression(power + 1, union) };
    }
  }

  #startsReference(): boolean {
    const token = this.#token;
    return token !== undefined && (token.type === 'area' || token.type === 'name' || token.type === 'function' || token.type === 'table'
      || token.type === '(' || token.type === 'error');
  }

  #operand(union: boolean): Node {
    const before = this.#spaces();
    const node = this.#bare(union);
    return before ? { ...node, before } : node;
  }

  #bare(union: boolean): Node {
    const token = this.#token;
    if (!token) this.#fail('Something is missing at the end');
    this.#index++;
    const { type, text } = token;
    switch (type) {
      case 'number': return numberNode(text, this.#finite(text));
      case 'text': return { type: 'text', value: unquote(text) };
      case 'logical': return { type: 'logical', value: text.toUpperCase() === 'TRUE' };
      case 'error': return errorNode(text);
      case 'area': return { type: 'area', ...parseArea(text)! };
      case 'name': return nameNode(text);
      case 'table':
        if (bracketsEnd(text, text.indexOf('[', scanPrefix(text, 0)?.end ?? 0)) === undefined) {
          this.#index--;
          this.#fail("There is a ']' missing");
        }
        return parseTable(text);
      case 'function': {
        const { name, prefix } = split(text);
        return { type: 'call', name, ...(prefix && { prefix }), ...this.#args() };
      }
      case '(': {
        const inner = this.#expression(0, true);
        this.#expect(')');
        return { type: 'parentheses', inner };
      }
      case '{': return this.#array();
      case 'operator':
        if (text === '-' || text === '+') return { type: 'unary', operator: text, operand: this.#expression(SIGN + 1, union) };
        if (text === '@') return { type: 'unary', operator: '@', operand: this.#expression(POWERS[' ']!, union) };
    }
    this.#index--;
    return this.#fail(`'${text}' is not expected here`);
  }

  #args(): Pick<CallNode, 'args' | 'inside'> {
    this.#expect('(');
    const args: Node[] = [];
    for (;;) {
      const space = this.#spaces();
      if (this.#is(')') || this.#is(',')) args.push(space ? { type: 'missing', before: space } : { type: 'missing' });
      else {
        const arg = this.#expression(0, false);
        args.push(space ? { ...arg, before: space + (arg.before ?? '') } : arg);
      }
      if (this.#is(')')) break;
      if (!this.#is(',')) this.#fail("There is a ')' missing");
      this.#index++;
    }
    this.#index++;
    const [first] = args;
    if (args.length > 1 || first!.type !== 'missing') return { args };
    return { args: [], ...(first!.before && { inside: first!.before }) };
  }

  #array(): Node {
    const rows: Constant[][] = [[]];
    for (;;) {
      this.#spaces();
      rows.at(-1)!.push(this.#constant());
      this.#spaces();
      const token = this.#token;
      if (!token || !(token.type === ',' || token.type === ';' || token.type === '}')) this.#fail("There is a '}' missing");
      this.#index++;
      if (token.type === '}') return { type: 'array', rows };
      if (token.type === ';') rows.push([]);
    }
  }

  #constant(): Constant {
    const sign = this.#is('operator', '-') ? -1 : 1;
    if (sign < 0 || this.#is('operator', '+')) this.#index++;
    const token = this.#token;
    if (token?.type === 'number') return this.#index++, sign * this.#finite(token.text);
    if (token?.type === 'text') return this.#index++, unquote(token.text);
    if (token?.type === 'logical') return this.#index++, token.text.toUpperCase() === 'TRUE';
    if (token?.type === 'error') return this.#index++, { error: token.text.toUpperCase() as ErrorCode };
    return this.#fail('Only constants can be in an array');
  }
}

// Whether a space behind it can mean what it shares with something else. An error is there where cells were deleted.
function isReference(node: Node): boolean {
  switch (node.type) {
    case 'area': case 'name': case 'table': case 'call': case 'parentheses': case 'error': return true;
    case 'binary': return node.operator === ':' || node.operator === ' ' || node.operator === ',';
    case 'unary': return node.operator === '@';
    case 'postfix': return node.operator === '#';
    default: return false;
  }
}

const unquote = (text: string): string => text.slice(1, -1).replaceAll('""', '"');

function numberNode(text: string, value: number): Node {
  return String(value) === text ? { type: 'number', value } : { type: 'number', value, text };
}

function errorNode(text: string): Node {
  const code = text.match(/#[A-Z/_0]+[!?]?/i)![0].toUpperCase() as ErrorCode;
  return code === text ? { type: 'error', value: code } : { type: 'error', value: code, text };
}

function split(text: string): { readonly name: string; readonly prefix?: string; readonly sheet?: SheetPrefix } {
  const sheet = text.includes('!') ? scanPrefix(text, 0) : undefined;
  const marked = text.slice(sheet?.end ?? 0).match(PREFIX)?.[0].length ?? 0;
  const length = (sheet?.end ?? 0) + marked;
  return { name: text.slice(length), ...(length && { prefix: text.slice(0, length) }), ...(sheet && { sheet: sheet.sheet }) };
}

function nameNode(text: string): Node {
  const { name, prefix, sheet } = split(text);
  if (sheet && name.startsWith("'")) return { type: 'name', name: name.slice(1, -1).replaceAll("''", "'"), sheet, quoted: true };
  if (sheet) return { type: 'name', name, sheet };
  return { type: 'name', name, ...(prefix && { prefix }) };
}

const PARTS: Readonly<Record<string, TablePart>> = { '#all': '#All', '#data': '#Data', '#headers': '#Headers', '#totals': '#Totals', '#this row': '#This Row' };

export function parseTable(text: string): TableNode {
  const prefix = text.includes('!') ? scanPrefix(text, 0) : undefined;
  const open = text.indexOf('[', prefix?.end ?? 0);
  const table = text.slice(prefix?.end ?? 0, open);
  const inner = text.slice(open + 1, text.endsWith(']') ? -1 : undefined);
  const parts: TablePart[] = [], columns: string[] = [];
  const add = (item: string): void => {
    const part = entryOf(PARTS, item.toLowerCase());
    if (part) parts.push(part);
    else if (item !== '') columns.push(item.replace(/'(.)/gs, '$1'));
  };
  let at = 0;
  if (inner.trimStart().startsWith('@')) {
    parts.push('#This Row');
    at = inner.indexOf('@') + 1;
  }
  if (!/^\s*\[/.test(inner.slice(at))) add(at ? inner.slice(at).trim() : inner);
  else for (const [, item] of inner.slice(at).matchAll(/\[((?:[^\]']|'.){0,1000})\]/gs)) add(item!);
  return {
    type: 'table', parts, text, ...(table && { table }), ...(prefix && { sheet: prefix.sheet }),
    ...(columns[0] !== undefined && { from: columns[0] }), ...(columns[1] !== undefined && { to: columns[1] }),
  };
}
