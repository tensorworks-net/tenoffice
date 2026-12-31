// Formulas as trees. What they are made of is Visio's own: numbers with units (`0.25IN`), cells of this shape and of others
// (`Geometry1.X2`, `Sheet.5!Prop.Cost`), and functions, some of them about a shape as well (`Sheet.5!NAME()`).
import { entryOf } from '../../core/entries.ts';
import { currencyOf } from './currency.ts';
import { unitName, unitOf, UNITS } from './units.ts';
import { errorOf, type ErrorCode, type Value } from './value.ts';

export type Node =
  | { readonly kind: 'value'; readonly value: Value; readonly unit?: string }
  | { readonly kind: 'error'; readonly code: ErrorCode }
  | CellNode
  | CallNode
  | { readonly kind: 'negative'; readonly of: Node }
  | { readonly kind: 'operation'; readonly operator: Operator; readonly left: Node; readonly right: Node };

export type Operator = '^' | '*' | '/' | '+' | '-' | '&' | '<' | '<=' | '>' | '>=' | '=' | '<>';

export interface CellNode extends CellPlace {
  readonly kind: 'cell';
  readonly sheet?: SheetReference;
}

export interface CallNode {
  readonly kind: 'call';
  readonly name: string;                   // in capitals
  readonly arguments: readonly (Node | undefined)[];
  readonly sheet?: SheetReference;
}

// Where a cell is in its sheet.
export interface CellPlace {
  readonly section?: string;
  readonly row?: string;                   // the row's key in the section: its number in the file, or its name
  readonly cell: string;
  readonly key: string;                    // all three as one
}

// `page` and `master` say which one the shape is on, when it is another than that of the formula.
export interface SheetReference {
  readonly shape?: string;                 // 'Sheet.5', or a shape's name
  readonly of?: 'page' | 'document' | 'style';
  readonly page?: string;
  readonly master?: string;
  readonly found?: CallNode;               // CONTAINERSHEETREF(1)!Width: a function finds it
}

const DEEPEST = 200;

// ---- cells ----

const SECTIONS: Readonly<Record<string, string>> = {
  actions: 'Actions', char: 'Character', connections: 'Connection', controls: 'Control', fields: 'Field', fillgradientstops: 'FillGradient', hyperlink: 'Hyperlink', layers: 'Layer',
  linegradientstops: 'LineGradient', para: 'Paragraph', prop: 'Property', reviewer: 'Reviewer', scratch: 'Scratch', smarttags: 'ActionTag', tabs: 'Tabs', user: 'User',
};
// The cell that is meant when only a row is named. Rows of these sections have names.
const DEFAULT_CELLS: Readonly<Record<string, string>> = { User: 'Value', Property: 'Value', Actions: 'Menu', Control: 'X', Hyperlink: 'Description', ActionTag: 'X' };

export const placeOf = (cell: string, section?: string, row?: string): CellPlace => (section === undefined ? { cell, key: cell }
  : row === undefined ? { section, cell, key: `${section}.${cell}` } : { section, row, cell, key: `${section}.${row}.${cell}` });

// `index` is what stood in brackets behind it, from 1.
export function parsePlace(words: readonly string[], index?: number): CellPlace {
  const [first = '', second, third] = words;
  if (second === undefined) return placeOf(first);
  const geometry = /^geometry(\d+)$/i.exec(first)?.[1], section = geometry ? `Geometry${geometry}` : entryOf(SECTIONS, first.toLowerCase()) ?? first;
  if (third !== undefined) return placeOf(third, section, second);
  // Before Actions had names Visio wrote Actions.Action for the first row, Actions.Action[2] for the next.
  if (section === 'Actions' && /^action$/i.test(second)) return placeOf('Action', section, `Row_${index ?? 1}`);
  const letter = /^([A-Za-z])(\d+)$/.exec(second), usual = entryOf(DEFAULT_CELLS, section);
  // Rows of geometries are counted from 1 in files too, for their first is the geometry itself
  if (letter && (!usual || section === 'Control')) return placeOf(letter[1]!.toUpperCase(), section, String(Number(letter[2]) - (geometry ? 0 : 1)));
  if (index !== undefined) return placeOf(second, section, String(index - (geometry ? 0 : 1)));
  if (geometry) return placeOf(second, section);
  return usual ? placeOf(usual, section, second) : placeOf(second, section, '0');
}

// ---- the grammar ----

const PRECEDENCE: Readonly<Record<string, number>> = { '^': 6, '*': 5, '/': 5, '+': 4, '-': 4, '&': 3, '<': 2, '<=': 2, '>': 2, '>=': 2, '=': 1, '<>': 1 };
const WORDS: Readonly<Record<string, Operator>> = { _EQ_: '=', _NE_: '<>', _LT_: '<', _LE_: '<=', _GT_: '>', _GE_: '>=' };

const SPACE = /\s*/y, NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y, UNIT = /\s*([A-Za-z_]{1,5}(?![\w.!(])|[%"'°])/y;
const NAME = /[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*/uy, PART = /\.([\p{L}\p{M}\p{N}_]+)/uy, OPERATOR = /<=|>=|<>|[-^*/+&<>=]/y, INDEX = /\[\s*(\d{1,9})\s*\]/y;
const POWER = /\^(-?\d{1,3})(?![.\w])/y;
const ERROR = /#(?:NULL!|DIV\/0!?|VALUE!|REF!|NAME\?|NUM!|N\/A|DIM!)/y;
const GUID = /\{[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\}/iy;

// Edits to BOUND and SETATREF replace just one argument. Collect offsets only for those
// edits, so the cached syntax tree for normal formula evaluation stays small.
export interface WrittenCall {
  readonly node: CallNode;
  readonly from: number;
  readonly open: number;
  readonly end: number;
  readonly spans: readonly (readonly [from: number, end: number])[];
}

interface WrittenPage { readonly name: string; readonly from: number; readonly end: number }
export interface WrittenCell { readonly node: CellNode; readonly from: number; readonly end: number }

class Parser {
  readonly #text: string;
  readonly #calls: WrittenCall[] | undefined;
  readonly #pages: WrittenPage[] | undefined;
  readonly #cells: WrittenCell[] | undefined;
  #at = 0;
  #depth = 0;

  constructor(text: string, calls?: WrittenCall[], pages?: WrittenPage[], cells?: WrittenCell[]) {
    this.#text = text;
    this.#calls = calls;
    this.#pages = pages;
    this.#cells = cells;
    if (text.startsWith('=')) this.#at++;
  }

  all(): Node {
    const node = this.#operations(0);
    this.#take(SPACE);
    if (this.#at < this.#text.length) throw errorOf('#NAME?');
    return node;
  }

  #take(pattern: RegExp): RegExpExecArray | undefined {
    pattern.lastIndex = this.#at;
    const match = pattern.exec(this.#text);
    if (match) this.#at = pattern.lastIndex;
    return match ?? undefined;
  }

  #is(character: string): boolean {
    this.#take(SPACE);
    if (this.#text[this.#at] !== character) return false;
    this.#at++;
    return true;
  }

  #expect(character: string): void {
    if (!this.#is(character)) throw errorOf('#NAME?');
  }

  #operator(): Operator | undefined {
    this.#take(SPACE);
    const sign = this.#take(OPERATOR)?.[0];
    if (sign !== undefined) return sign as Operator;
    if (this.#text[this.#at] !== '_') return undefined;
    const from = this.#at, word = entryOf(WORDS, this.#take(NAME)?.[0].toUpperCase() ?? '');
    if (!word) this.#at = from;
    return word;
  }

  // Those that bind more than `least`; equal ones go from left to right.
  #operations(least: number): Node {
    if (++this.#depth > DEEPEST) throw errorOf('#VALUE!');
    let left = this.#operand();
    for (;;) {
      const from = this.#at, operator = this.#operator();
      if (!operator || PRECEDENCE[operator]! <= least) { this.#at = from; break; }
      left = { kind: 'operation', operator, left, right: this.#operations(PRECEDENCE[operator]!) };
    }
    this.#depth--;
    return left;
  }

  #operand(): Node {
    this.#take(SPACE);
    const character = this.#text[this.#at];
    if (character === '-' || character === '+') {
      this.#at++;
      if (++this.#depth > DEEPEST) throw errorOf('#VALUE!');
      const of = this.#operand();
      this.#depth--;
      return character === '+' ? of : of.kind === 'value' && typeof of.value === 'number' ? { ...of, value: -of.value } : { kind: 'negative', of };
    }
    if (character === '(') {
      this.#at++;
      const inner = this.#operations(0);
      this.#expect(')');
      return inner;
    }
    if (character === '"') return { kind: 'value', value: this.#quoted('"') };
    if (character === '{') {
      const guid = this.#take(GUID)?.[0];
      if (!guid) throw errorOf('#NAME?');
      return { kind: 'value', value: guid };
    }
    if (character === '#') {
      const code = this.#take(ERROR)?.[0];
      if (!code) throw errorOf('#NAME?');
      return { kind: 'error', code: code === '#DIV/0' ? '#DIV/0!' : code === '#DIM!' ? '#VALUE!' : code as ErrorCode };
    }
    const number = this.#take(NUMBER)?.[0];
    return number === undefined ? this.#named() : this.#measure(Number(number));
  }

  // Doubled quotes stand for one.
  #quoted(mark: string): string {
    let text = '';
    for (this.#at++; ; this.#at++) {
      const end = this.#text.indexOf(mark, this.#at);
      if (end < 0) throw errorOf('#NAME?');
      text += this.#text.slice(this.#at, end);
      this.#at = end + 1;
      if (this.#text[this.#at] !== mark) return text;
      text += mark;
    }
  }

  // `3FT 6IN`, `45° 30' 10"` and `2P 6` are one number each.
  #measure(number: number): Node {
    const from = this.#at, name = this.#take(UNIT)?.[1], unit = name === undefined ? undefined : unitOf(name);
    if (!unit) {
      const currency = name?.length === 3 && currencyOf(number, name);
      if (currency) return { kind: 'value', value: currency, unit: 'CY' };
      this.#at = from;
      return { kind: 'value', value: number };
    }
    // An attached integer exponent belongs to the unit. (2FT)^2 squares
    // the entire expression, while 2FT^2 denotes two square feet.
    if (this.#text[this.#at] === '^') {
      const at = this.#at, power = this.#take(POWER)?.[1];
      const powered = power && unitOf(`${unitName(unit)}^${power}`);
      if (powered) return { kind: 'value', value: number * powered.size, unit: unitName(powered) };
      this.#at = at;
    }
    let value = number * unit.size, compound: string | undefined;
    if (unit === UNITS['FT'] || unit === UNITS['P'] || unit === UNITS['C'] || name === '°') {
      for (const smaller of name === '°' ? ['AM', 'AS'] : unit === UNITS['FT'] ? ['IN'] : unit === UNITS['P'] ? ['PT'] : ['D']) {
        const before = this.#at;
        this.#take(SPACE);
        const more = this.#at > before || name === '°' ? this.#take(NUMBER)?.[0] : undefined, after = more === undefined ? undefined : this.#take(UNIT)?.[1];
        if (more === undefined || (after === undefined && smaller === 'IN')) { this.#at = before; break; }
        compound = name === '°' ? 'AD' : unit === UNITS['FT'] ? 'F_I' : unit === UNITS['P'] ? 'P_PT' : 'C_D';
        value += Number(more) * entryOf(UNITS, smaller)!.size;
      }
    }
    return { kind: 'value', value, unit: compound ?? unitName(unit) };
  }

  // Cells, functions, and the sheets that they are of.
  #named(): Node {
    const start = this.#at;
    let sheet: SheetReference | undefined;
    for (;;) {
      this.#take(SPACE);
      const from = this.#at, quote = this.#text[this.#at];
      const words = quote === '\'' || (sheet?.of === 'style' && quote === '"') ? [this.#quoted(quote)] : this.#words();
      const word = words[0]!, lower = word.toLowerCase();
      if (words.length === 1 && (lower === 'pages' || lower === 'masters') && this.#text[this.#at] === '[') {
        const start = ++this.#at, quote = this.#text[start];
        let name: string;
        if (quote === '"' || quote === "'") name = this.#quoted(quote);
        else {
          const end = this.#text.indexOf(']', this.#at);
          if (end < 0) throw errorOf('#NAME?');
          name = this.#text.slice(this.#at, end);
          this.#at = end;
        }
        if (lower === 'pages') this.#pages?.push({ name, from: start, end: this.#at });
        this.#expect(']');
        this.#expect('!');
        sheet = lower === 'pages' ? { page: name } : { master: name };
        continue;
      }
      if (words.length === 1 && this.#text[this.#at] === '(') {
        const open = this.#at, spans: [number, number][] | undefined = this.#calls && [];
        const call: CallNode = { kind: 'call', name: word.toUpperCase(), arguments: this.#arguments(spans), ...(sheet && { sheet }) };
        if (spans) this.#calls!.push({ node: call, from, open, end: this.#at, spans });
        if (this.#text[this.#at] !== '!') return call;
        this.#at++;
        sheet = { found: call };
        continue;
      }
      if (this.#text[this.#at] === '!') {
        this.#at++;
        sheet = this.#sheet(words.join('.'), lower, sheet);
        continue;
      }
      if (words.length === 1 && !sheet && (lower === 'true' || lower === 'false')) return { kind: 'value', value: lower === 'true' };
      const index = this.#take(INDEX)?.[1];
      const node: CellNode = { kind: 'cell', ...parsePlace(words, index === undefined ? undefined : Number(index)), ...(sheet && { sheet }) };
      this.#cells?.push({ node, from: start, end: this.#at });
      return node;
    }
  }

  #sheet(name: string, lower: string, before: SheetReference | undefined): SheetReference {
    if (before?.of === 'style' && before.shape === undefined) return { of: 'style', shape: name };
    if (lower === 'thedoc') return { of: 'document' };
    if (lower === 'styles') return { of: 'style' };
    if (lower === 'thepage') return { ...before, of: 'page' };
    return { ...before, shape: name };
  }

  #words(): string[] {
    const first = this.#take(NAME)?.[0];
    if (first === undefined) throw errorOf('#NAME?');
    const words = [first];
    for (let part = this.#take(PART); part; part = this.#take(PART)) words.push(part[1]!);
    return words;
  }

  #arguments(spans?: [number, number][]): (Node | undefined)[] {
    const list: (Node | undefined)[] = [];
    this.#at++;
    if (this.#is(')')) return list;
    for (;;) {
      this.#take(SPACE);
      const from = this.#at, next = this.#text[from];
      list.push(next === ',' || next === ')' ? undefined : this.#operations(0));
      spans?.push([from, this.#at]);
      if (this.#is(')')) return list;
      this.#expect(',');
    }
  }
}

// Children precede their enclosing calls. An unrecognized formula is left intact.
export function writtenCalls(text: string, cells?: WrittenCell[]): { readonly root: Node; readonly calls: readonly WrittenCall[] } | undefined {
  const calls: WrittenCall[] = [];
  try { return { root: new Parser(text, calls, undefined, cells).all(), calls }; }
  catch (error) {
    if (!(error instanceof Error && 'code' in error)) throw error;
    return undefined;
  }
}

// Change just the sheet qualifiers, preserving formula text and string literals.
// A missing replacement means the referenced page was deleted.
export function changePageNames(text: string, replace: (name: string) => string | undefined): string | undefined {
  const pages: WrittenPage[] = [];
  try { new Parser(text, undefined, pages).all(); }
  catch (error) {
    if (!(error instanceof Error && 'code' in error)) throw error;
    return text;
  }
  let result = '', at = 0;
  for (const { name, from, end } of pages) {
    const next = replace(name);
    if (next === undefined) return undefined;
    if (next === name) continue;
    const first = text[from], quote = first === '"' || first === "'" ? first : next.includes(']') || /^['"]/.test(next) ? "'" : '';
    result += text.slice(at, from) + (quote ? quote + next.replaceAll(quote, quote + quote) + quote : next);
    at = end;
  }
  return at ? result + text.slice(at) : text;
}

const MOST = 20_000;                       // formulas that are remembered; a drawing has a few hundred different ones
const known = new Map<string, Node>();

// The tree of a formula. One that is no formula is an error, as if it stood there.
export function parseFormula(text: string): Node {
  let node = known.get(text);
  if (node) return node;
  try {
    node = new Parser(text).all();
  } catch (error) {
    if (!(error instanceof Error && 'code' in error)) throw error;
    node = { kind: 'error', code: '#NAME?' };
  }
  if (known.size >= MOST) known.clear();
  known.set(text, node);
  return node;
}

// Whether it can be read. One that is nothing but an error, '#REF!', can.
export const isFormula = (text: string): boolean => parseFormula(text).kind !== 'error' || /^=?\s*#[A-Z]/.test(text.trimStart());
