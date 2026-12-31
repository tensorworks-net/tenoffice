// The instruction of a field (§17.16.1): its name, its arguments and its switches. DATE \@ "d MMMM" \* Upper
import { entryOf } from '../../core/entries.ts';
import type { Hyperlink } from '../../core/text/properties.ts';

export interface Instruction {
  readonly name: string;                   // in capitals: 'DATE'. '=' for a formula, and '' if there is nothing
  readonly arguments: readonly string[];
  readonly switches: ReadonlyMap<string, string>; // 'o' → '1-3', and '' for those without an argument. \* may be there twice, and is in `formats`
  readonly inOrder: readonly (readonly [letter: string, argument: string])[]; // the same, for fields that may have one several times
  readonly formats: readonly string[];     // the arguments of \*
  readonly comparison?: Comparison;        // of IF and its like, which have it before their arguments
  readonly formula?: string;               // what is between = and the switches
}
export interface Comparison { readonly left: Operand; readonly operator: string; readonly right: Operand }
export interface Operand { readonly text: string; readonly quoted: boolean; readonly computed?: boolean } // by a field within

// The switches of a field that have an argument behind them, besides those all fields have: \* \# \@
const TAKING: Readonly<Record<string, string>> = {
  ASK: 'd', FILLIN: 'd', HYPERLINK: 'lot', INCLUDEPICTURE: 'c', INCLUDETEXT: 'cntx', INDEX: 'bcdefghklopsz', MERGEFIELD: 'bf', REF: 'd', SEQ: 'rs', SYMBOL: 'fs', LISTNUM: 'ls', AUTONUM: 's', AUTONUMLGL: 's',
  ADDRESSBLOCK: 'cefl', BIBLIOGRAPHY: 'flm', CITATION: 'fklmpsv', GREETINGLINE: 'efl', TA: 'clrs', TC: 'fl', TOA: 'bcdegls', TOC: 'abcdflnopst', XE: 'frty', ADVANCE: 'dulrxy',
};
const COMPARING: ReadonlySet<string> = new Set(['IF', 'COMPARE', 'NEXTIF', 'SKIPIF']);
const OPERATOR = /^(<>|<=|>=|=|<|>)/;
const QUOTES: Readonly<Record<string, string>> = { '"': '"', '\u201c': '\u201d', '\u201d': '\u201d', '\u201e': '\u201c' };

type Token = Operand & { readonly switch?: true; readonly operator?: true };

// What a field within the instruction (\x13 code \x14 result \x15) stands for is asked of `nested`: by default its result.
type Nested = (instruction: string, result: string) => string;

export function parseInstruction(text: string, nested: Nested = (_, result) => result): Instruction {
  const [start = '', own = ''] = /^\s*(=|[^\s\\"=<>\x13]+)/.exec(text) ?? [], name = own.toUpperCase(), rest = text.slice(start.length);
  if (name === '=') {
    const end = endOfFormula(rest);
    return { name, ...sort(name, tokens(rest.slice(end), nested, false)), formula: expand(rest.slice(0, end), nested) };
  }
  const found = tokens(rest, nested, COMPARING.has(name));
  if (!COMPARING.has(name)) return { name, ...sort(name, found) };
  const at = found.findIndex(({ operator }) => operator), side = (part: readonly Token[]): Operand => ({ text: part.map((token) => token.text).join(' '), quoted: part.some(({ quoted }) => quoted), computed: part.some(({ computed }) => computed) });
  if (at < 0) return { name, ...sort(name, found) };
  return { name, ...sort(name, found.slice(at + 2)), comparison: { left: side(found.slice(0, at)), operator: found[at]!.text, right: side(found.slice(at + 1, at + 2)) } };
}

// The names, in capitals, of a field and of those within its code.
export const fieldName = (instruction: string): string => /^\s*([^\s\\"]+)/.exec(instruction)?.[1]?.toUpperCase() ?? '';
export const namesIn = (instruction: string): string[] => [...instruction.matchAll(/(?:^|\x13)\s*(=|[^\s\\"\x13-\x15]+)/g)].map(([, name = '']) => name.toUpperCase());

// A QUOTE around style references, e.g. a chapter number and name, needs the page when used in a header.
export const quotesStyle = (instruction: string): boolean => /\x13\s*STYLEREF\b/i.test(instruction);
export const quotedText = ({ arguments: own }: Instruction): string =>
  own.map((text) => (/^(?:0x[\da-f]{1,4}|\d{1,3})$/i.test(text) ? String.fromCharCode(Number(text)) : text)).join(' ');

function sort(name: string, all: readonly Token[], visit?: (key: number | string, token: Token) => void): Pick<Instruction, 'arguments' | 'switches' | 'inOrder' | 'formats'> {
  const own: string[] = [], switches = new Map<string, string>(), inOrder: [string, string][] = [], formats: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const { text, switch: isSwitch } = all[i]!, letter = text.toLowerCase();
    if (!isSwitch) {
      visit?.(own.length, all[i]!);
      own.push(text);
      continue;
    }
    const takes = '*#@'.includes(letter) || entryOf(TAKING, name)?.includes(letter), next = all[i + 1];
    const word = takes && next && !next.switch ? all[++i] : undefined, argument = word?.text ?? '';
    if (word) visit?.(letter, word);
    if (letter === '*') formats.push(argument);
    else {
      inOrder.push([letter, argument]);
      if (!switches.has(letter)) switches.set(letter, argument); // the first of each counts
    }
  }
  return { arguments: own, switches, inOrder, formats };
}

type Position = readonly [start: number, end: number];
function tokens(text: string, nested: Nested, comparing: boolean, positions?: Map<Token, Position>): Token[] {
  const found: Token[] = [];
  for (let at = 0; at < text.length;) {
    const operator = comparing && !found.some((token) => token.operator) ? OPERATOR.exec(text.slice(at, at + 2))?.[1] : undefined;
    if (/\s/.test(text[at]!)) at++;
    else if (operator) {
      found.push({ text: operator, quoted: false, operator: true });
      at += operator.length;
    } else if (text[at] === '\\' && /[a-z*#@!]/i.test(text[at + 1] ?? '')) {
      found.push({ text: text[at + 1]!, quoted: false, switch: true });
      at += 2;
    } else {
      const word = readWord(text, at, nested, comparing);
      positions?.set(word.token, [at, word.end]);
      found.push(word.token);
      at = word.end;
    }
  }
  return found;
}

// The argument or switch that names a bookmark in this document. Keep the original spelling and formatting of the rest
// of the instruction, including quoted prompts and any number of switches before the name.
const BOOKMARK: Readonly<Record<string, number | string>> = {
  REF: 0, PAGEREF: 0, NOTEREF: 0, GOTOBUTTON: 0, SEQ: 1, TOC: 'b', INDEX: 'b', TOA: 'b', XE: 'r', TA: 'r', HYPERLINK: 'l',
};
export function bookmarkIn(text: string): { readonly name: string; readonly from: number; readonly to: number } | undefined {
  const [start = '', command = ''] = /^\s*([a-z]+)\b/i.exec(text) ?? [], field = command.toUpperCase(), key = entryOf(BOOKMARK, field);
  if (key === undefined) return undefined;
  const rest = text.slice(start.length), positions = new Map<Token, Position>();
  let found: Token | undefined;
  const { arguments: [url] } = sort(field, tokens(rest, () => '', false, positions), (arg, token) => { if (arg === key) found ??= token; });
  if (!found || found.computed || (field === 'HYPERLINK' && url)) return undefined;
  const [at, end] = positions.get(found)!, quote = Number(found.quoted);
  return { name: found.text, from: start.length + at + quote, to: start.length + end - quote };
}

// An operator that nothing is between it and the word before: in 5=5 it is a part of the word, in x="5" it is not.
const isApart = (text: string, at: number): boolean => {
  const operator = OPERATOR.exec(text.slice(at, at + 2))?.[1], next = operator && text[at + operator.length];
  return !!operator && (text[at - 1] === '\x15' || next === '\x13' || (next !== undefined && Object.hasOwn(QUOTES, next)));
};

// A word, or what is in quotes. A field in either is part of it, whatever its result has in it.
function readWord(text: string, at: number, nested: Nested, comparing: boolean): { readonly token: Token; readonly end: number } {
  const close = entryOf(QUOTES, text[at]!), quoted = close !== undefined;
  let value = '', i = quoted ? at + 1 : at, field = false;
  while (i < text.length) {
    const character = text[i]!;
    if (character === '\x13') {
      const inner = fieldAt(text, i);
      value += nested(inner.instruction, inner.result);
      field = true;
      i = inner.end;
    } else if (quoted ? character === close || character === '"' : /[\s"]/.test(character) || (comparing && isApart(text, i))) {
      break;
    } else if (character === '\\' && i + 1 < text.length && (quoted || text[i + 1] === '\\' || text[i + 1] === '"')) {
      // Backslashes are for quotes and for themselves; before anything else, as in paths, they are what they are.
      value += /["\\\u201c\u201d]/.test(text[i + 1]!) ? text[i + 1]! : character + text[i + 1]!;
      i += 2;
    } else {
      value += character;
      i++;
    }
  }
  return { token: { text: value, quoted, computed: field }, end: quoted ? i + 1 : Math.max(i, at + 1) };
}

// A field within, from its \x13 on.
function fieldAt(text: string, at: number): { readonly instruction: string; readonly result: string; readonly end: number } {
  let depth = 0, separator = -1, i = at;
  for (; i < text.length; i++) {
    if (text[i] === '\x13') depth++;
    else if (text[i] === '\x14' && depth === 1 && separator < 0) separator = i;
    else if (text[i] === '\x15' && --depth === 0) break;
  }
  return { instruction: text.slice(at + 1, separator < 0 ? i : separator), result: separator < 0 ? '' : text.slice(separator + 1, i), end: i + 1 };
}

function expand(text: string, nested: Nested): string {
  let out = '';
  for (let i = 0; i < text.length;) {
    if (text[i] !== '\x13') out += text[i++];
    else {
      const inner = fieldAt(text, i);
      out += nested(inner.instruction, inner.result);
      i = inner.end;
    }
  }
  return out;
}

function endOfFormula(text: string): number {
  let quoted = false, depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (text[i] === '\x13') depth++;
    else if (text[i] === '\x15') depth--;
    else if (text[i] === '\\' && !quoted && !depth) return i;
  }
  return text.length;
}

// Where a HYPERLINK field leads: HYPERLINK "https://…" \l "bookmark" \o "tip" \t "_blank"
export function linkOf(instruction: string): Hyperlink | undefined {
  const { name, arguments: [url], switches } = parseInstruction(instruction);
  const anchor = switches.get('l'), tooltip = switches.get('o'), target = switches.get('n') !== undefined ? '_blank' : switches.get('t');
  if (name !== 'HYPERLINK' || !(url || anchor)) return undefined;
  return { ...(url && { url }), ...(anchor && { anchor }), ...(tooltip && { tooltip }), ...(target && { target }) };
}
