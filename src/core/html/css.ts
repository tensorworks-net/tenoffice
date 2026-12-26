// Style sheets as text cut into rules and declarations. Values stay text, for values.ts to read. What the syntax does not
// allow is skipped the way browsers do it: a declaration at a time.
import { entryOf } from '../entries.ts';

export interface Declaration {
  readonly name: string;                   // in small letters, but for --custom ones
  readonly value: string;
  readonly important?: boolean;
}

export interface Rule {
  readonly selector: Selector;
  readonly declarations: readonly Declaration[];
}

// `@page WordSection1 { … }`, `@list l0:level1 { … }`, `@font-face { … }`
export interface AtRule {
  readonly name: string;
  readonly prelude: string;
  readonly declarations: readonly Declaration[];
}

export interface Sheet {
  readonly rules: readonly Rule[];
  readonly at: readonly AtRule[];
}

// ---- cutting ----

// Goes over what is in quotes, brackets and comments.
const PIECE = /\/\*[^]*?(?:\*\/|$)|"(?:[^"\\]|\\[^])*(?:"|$)|'(?:[^'\\]|\\[^])*(?:'|$)|\\[^]|[^"'\\/()[\]{};, ]+/y;

// Where the first of these characters stands, that is not in quotes or brackets, or the end.
function find(text: string, wanted: string, from: number): number {
  let depth = 0;
  for (let at = from; at < text.length; ) {
    const character = text[at]!;
    if (!depth && wanted.includes(character)) return at;
    if (character === '(' || character === '[' || character === '{') depth++;
    else if ((character === ')' || character === ']' || character === '}') && depth) depth--;
    PIECE.lastIndex = at;
    at = PIECE.test(text) ? PIECE.lastIndex : at + 1;
  }
  return text.length;
}

export function split(text: string, separator: string): string[] {
  if (!/["'([{\\/]/.test(text)) return text.split(separator);
  const parts: string[] = [];
  for (let at = 0; at <= text.length; ) {
    const end = find(text, separator, at);
    parts.push(text.slice(at, end));
    at = end + 1;
  }
  return parts;
}

// The words of a value: `1px solid rgb(0, 0, 0)` is three.
export const wordsOf = (value: string): string[] =>
  /["'(\\]/.test(value) ? split(value.replace(/\s+/g, ' '), ' ').filter(Boolean) : value.split(/\s+/).filter(Boolean);

const withoutComments = (text: string): string => (text.includes('/*') ? text.replace(/\/\*[^]*?(?:\*\/|$)/g, ' ') : text);

export function parseDeclarations(text: string): Declaration[] {
  const declarations: Declaration[] = [];
  for (const part of split(withoutComments(text), ';')) {
    const colon = part.indexOf(':');
    if (colon < 1) continue;
    const name = part.slice(0, colon).trim();
    let value = part.slice(colon + 1).trim();
    if (!value || /[\s{}]/.test(name)) continue;
    const important = /!\s*important$/i.test(value);
    if (important) value = value.slice(0, value.lastIndexOf('!')).trimEnd();
    declarations.push({ name: name.startsWith('--') ? name : name.toLowerCase(), value, ...(important && { important }) });
  }
  return declarations;
}

const NESTED = new Set(['media', 'supports', 'layer', 'container', 'scope']);

export function parseSheet(source: string): Sheet {
  const rules: Rule[] = [], at: AtRule[] = [];
  readRules(withoutComments(source.replace(/<!--|-->/g, ' ')), rules, at, 0);
  return { rules, at };
}

const SPACE = /\s*/y;
function readRules(text: string, rules: Rule[], at: AtRule[], depth: number): void {
  for (let position = 0; position < text.length; ) {
    // Only what begins with an @ may end without a block. A selector with a semicolon is wrong, and means nothing.
    SPACE.lastIndex = position;
    SPACE.test(text);
    const start = SPACE.lastIndex, open = find(text, text[start] === '@' ? '{;' : '{', start), prelude = text.slice(start, open).trim();
    if (text[open] !== '{') { // @import, or the end
      position = open + 1;
      continue;
    }
    const close = find(text, '}', open + 1), block = text.slice(open + 1, close);
    position = close + 1;
    if (prelude[0] !== '@') {
      const declarations = parseDeclarations(block);
      if (declarations.length) for (const selector of split(prelude, ',').map(parseSelector)) if (selector) rules.push({ selector, declarations });
      continue;
    }
    const [, name = '', condition = ''] = /^@([\w-]+)\s*([^]*)$/.exec(prelude) ?? [];
    if (!NESTED.has(name)) at.push({ name: name.toLowerCase(), prelude: condition, declarations: parseDeclarations(block) });
    else if (depth < 8 && (name !== 'media' || split(condition, ',').some(isOnScreen))) readRules(block, rules, at, depth + 1);
  }
}

// Media queries are answered as if by a window of 1280 pixels.
function isOnScreen(query: string): boolean {
  const type = /^\s*(not\s+)?(?:only\s+)?([a-z]+)/i.exec(query);
  if (type && !/^(?:all|screen)$/i.test(type[2]!) !== Boolean(type[1])) return false;
  for (const [, edge, width, unit] of query.matchAll(/\(\s*(min|max)-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
    const pixels = Number(width) * (unit!.toLowerCase() === 'px' ? 1 : 16);
    if (edge!.toLowerCase() === 'min' ? pixels > 1280 : pixels < 1280) return false;
  }
  return !/prefers-color-scheme\s*:\s*dark|prefers-contrast\s*:\s*more|forced-colors\s*:\s*active|orientation\s*:\s*portrait/i.test(query);
}

// ---- selectors ----

// A selector read from its end: what the element itself has to be, then what is to be found around it.
export interface Selector {
  readonly tag?: string;
  readonly id?: string;
  readonly classes: readonly string[];
  readonly tests: readonly SelectorTest[];
  readonly before?: { readonly relation: ' ' | '>' | '+' | '~'; readonly selector: Selector };
  readonly weight: number;                 // its specificity: 10000 for an id, 100 for a class, 1 for a tag
}
export type SelectorTest =
  | { readonly type: 'attribute'; readonly name: string; readonly operator?: string; readonly value?: string }
  | { readonly type: 'nth'; readonly step: number; readonly offset: number; readonly fromEnd?: boolean; readonly ofType?: boolean }
  | { readonly type: 'not'; readonly selectors: readonly Selector[] }
  | { readonly type: 'is'; readonly selectors: readonly Selector[] }
  | { readonly type: 'link' | 'root' | 'empty' };

const PART = /\s*([>+~])\s*|(\s+)|([a-z_][\w-]*(?:\\:[\w-]+)?|\*)|#((?:[\w-]|[^\0-\x7f]|\\.)+)|\.((?:[\w-]|[^\0-\x7f]|\\.)+)|\[\s*([\w:-]+)\s*(?:([~|^$*]?=)\s*("[^"]*"|'[^']*'|[^\]\s]+)\s*(?:[is]\s*)?)?\]|(::?)([\w-]+)(?:\(((?:[^()]|\([^()]*\))*)\))?/iy;

const EDGE: Readonly<Record<string, SelectorTest>> = {
  'first-child': { type: 'nth', step: 0, offset: 1 },
  'last-child': { type: 'nth', step: 0, offset: 1, fromEnd: true },
  'first-of-type': { type: 'nth', step: 0, offset: 1, ofType: true },
  'last-of-type': { type: 'nth', step: 0, offset: 1, fromEnd: true, ofType: true },
  link: { type: 'link' }, 'any-link': { type: 'link' }, root: { type: 'root' }, empty: { type: 'empty' },
};

const unescape = (name: string): string => name.replace(/\\(.)/g, '$1');

// Nothing if there is something in it that never holds for a document (:hover, ::before) or that is not understood.
export function parseSelector(source: string): Selector | undefined {
  const text = source.trim();
  let before: Selector['before'];
  let tag: string | undefined, id: string | undefined, classes: string[] = [], tests: SelectorTest[] = [], weight = 0, some = false;
  for (let at = 0; at < text.length; ) {
    PART.lastIndex = at;
    const match = PART.exec(text);
    if (!match) return undefined;
    at = PART.lastIndex;
    const [, relation, space, element, identity, name, attribute, operator, value, colons, pseudo, argument] = match;
    if (relation || space) {
      if (!some) return undefined;
      const selector: Selector = { classes, tests, weight, ...(tag && { tag }), ...(id && { id }), ...(before && { before }) };
      before = { relation: (relation ?? ' ') as ' ', selector };
      tag = id = undefined;
      classes = [];
      tests = [];
      some = false;
      continue;
    }
    some = true;
    if (element) {
      if (element !== '*') { tag = unescape(element).toLowerCase(); weight += 1; }
    } else if (identity) { id = unescape(identity); weight += 10000; }
    else if (name) { classes.push(unescape(name)); weight += 100; }
    else if (attribute) {
      tests.push({ type: 'attribute', name: attribute.toLowerCase(), ...(operator && { operator, value: value!.replace(/^(["'])([^]*)\1$/, '$2') }) });
      weight += 100;
    } else {
      const test = colons === '::' ? undefined : pseudoClass(pseudo!.toLowerCase(), argument);
      if (!test) return undefined;
      tests.push(test);
      weight += test.type === 'not' || test.type === 'is' ? Math.max(...test.selectors.map((selector) => selector.weight)) : 100;
    }
  }
  return some ? { classes, tests, weight, ...(tag && { tag }), ...(id && { id }), ...(before && { before }) } : undefined;
}

function pseudoClass(name: string, argument: string | undefined): SelectorTest | undefined {
  if (argument === undefined) return entryOf(EDGE, name);
  if (name === 'not' || name === 'is' || name === 'where') {
    const selectors = split(argument, ',').map(parseSelector).filter((selector) => selector !== undefined);
    return selectors.length ? { type: name === 'not' ? 'not' : 'is', selectors } : undefined;
  }
  const nth = /^nth-(last-)?(child|of-type)$/.exec(name);
  const formula = /^\s*(?:(odd|even)|([+-]?\d*)n(?:\s*([+-]\s*\d+))?|([+-]?\d+))\s*$/i.exec(argument);
  if (!nth || !formula) return undefined;
  const [, word, step, offset, only] = formula;
  return {
    type: 'nth',
    step: word ? 2 : step === undefined ? 0 : /\d/.test(step) ? Number(step) : step === '-' ? -1 : 1,
    offset: word ? (word.toLowerCase() === 'odd' ? 1 : 0) : Number((offset ?? only ?? '0').replace(/\s/g, '')),
    ...(nth[1] && { fromEnd: true }),
    ...(nth[2] === 'of-type' && { ofType: true }),
  };
}
