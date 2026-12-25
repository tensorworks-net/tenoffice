// An equation in words, for those who listen to it: "x squared over the end of a plus b". The words are a table, so that an
// application can bring those of another language.
import { entryOf } from '../../entries.ts';
import { classOf, markOf, plainLetter } from '../characters.ts';
import { nameOf } from '../linear/symbols.ts';
import { isHiddenPart, isStructure, nodesIn, type Equation, type MathNode, type MathRun, type Row, type Structure } from '../model.ts';

export interface MathWords {
  readonly characters: Readonly<Record<string, string>>;
  readonly over: string;                   // a over b
  readonly fraction: (top: string, bottom: string) => string;
  readonly choose: (top: string, bottom: string) => string;
  readonly root: (base: string, degree: string | undefined) => string;
  readonly squared: string;
  readonly cubed: string;
  readonly power: (exponent: string) => string;
  readonly sub: (index: string) => string;
  readonly preScripts: (sub: string, sup: string) => string;
  readonly large: (sign: string, from: string | undefined, to: string | undefined) => string;
  readonly of: string;
  readonly limit: (name: string, to: string) => string;
  readonly absolute: (inner: string) => string;
  readonly matrix: (rows: readonly (readonly string[])[]) => string;
  readonly equations: (lines: readonly string[]) => string;
  readonly cases: (lines: readonly string[]) => string;
  readonly accents: Readonly<Record<string, string>>;
  readonly above: (base: string, over: string) => string;
  readonly below: (base: string, under: string) => string;
  readonly bar: (base: string, top: boolean) => string;
  readonly crossed: string;
  readonly capital: string;
  readonly scripts: Readonly<Record<'bold' | 'script' | 'fraktur' | 'doubleStruck', string>>;
  readonly functions: Readonly<Record<string, string>>;
  readonly empty: string;
}

export const ENGLISH: MathWords = {
  characters: {
    '+': 'plus', '-': 'minus', '−': 'minus', '±': 'plus or minus', '∓': 'minus or plus', '×': 'times', '⋅': 'times', '·': 'times', '∗': 'times', '*': 'times', '÷': 'divided by', '/': 'over', '∕': 'over',
    '=': 'equals', '≠': 'is not equal to', '<': 'is less than', '>': 'is greater than', '≤': 'is less than or equal to', '≥': 'is greater than or equal to', '≈': 'is approximately equal to', '≡': 'is equivalent to',
    '∼': 'is similar to', '≅': 'is congruent to', '∝': 'is proportional to', '≪': 'is much less than', '≫': 'is much greater than', '∈': 'is in', '∉': 'is not in', '∋': 'contains', '⊂': 'is a subset of',
    '⊆': 'is a subset of or equal to', '⊃': 'is a superset of', '⊇': 'is a superset of or equal to', '∪': 'union', '∩': 'intersection', '∖': 'without', '∅': 'the empty set', '∧': 'and', '∨': 'or', '¬': 'not',
    '∀': 'for all', '∃': 'there exists', '∄': 'there does not exist', '→': 'goes to', '←': 'comes from', '↦': 'maps to', '⇒': 'implies', '⇐': 'is implied by', '⇔': 'if and only if', '↔': 'corresponds to',
    '∞': 'infinity', '∂': 'partial', '∇': 'nabla', '′': 'prime', '″': 'double prime', '‴': 'triple prime', '!': 'factorial', '%': 'percent', '°': 'degrees', '∠': 'angle', '⊥': 'is perpendicular to', '∥': 'is parallel to',
    '…': 'and so on', '⋯': 'and so on', '⋮': 'and so on', '⋱': 'and so on', '(': 'open parenthesis', ')': 'close parenthesis', '[': 'open bracket', ']': 'close bracket', '{': 'open brace', '}': 'close brace',
    '⟨': 'open angle bracket', '⟩': 'close angle bracket', '⌊': 'open floor', '⌋': 'close floor', '⌈': 'open ceiling', '⌉': 'close ceiling', '|': 'vertical bar', '‖': 'double vertical bar', '∣': 'divides', ',': 'comma', ':': 'colon',
    ';': 'semicolon', '.': 'point', '∴': 'therefore', '∵': 'because', '∘': 'of', '⊕': 'circled plus', '⊗': 'circled times', '†': 'dagger', ℏ: 'h bar', ℓ: 'l', ℵ: 'aleph',
    '∑': 'the sum', '∏': 'the product', '∐': 'the coproduct', '∫': 'the integral', '∬': 'the double integral', '∭': 'the triple integral', '∮': 'the contour integral', '⋃': 'the union', '⋂': 'the intersection',
    '⋁': 'the disjunction', '⋀': 'the conjunction', '⨁': 'the direct sum', '⨂': 'the tensor product',
  },
  over: 'over',
  fraction: (top, bottom) => `the fraction ${top} over ${bottom}, end fraction`,
  choose: (top, bottom) => `${top} choose ${bottom}`,
  root: (base, degree) => `the ${degree === undefined ? 'square' : degree === '3' ? 'cube' : `${degree}th`} root of ${base}`,
  squared: 'squared', cubed: 'cubed',
  power: (exponent) => `to the power ${exponent}`,
  sub: (index) => `sub ${index}`,
  preScripts: (sub, sup) => [sub && `pre sub ${sub}`, sup && `pre super ${sup}`].filter(Boolean).join(' '),
  large: (sign, from, to) => [sign, from && (to ? `from ${from}` : `over ${from}`), to && `to ${to}`].filter(Boolean).join(' '),
  of: 'of',
  limit: (name, to) => `${name} as ${to}`,
  absolute: (inner) => `the absolute value of ${inner}`,
  matrix: (rows) => `the ${rows.length} by ${Math.max(0, ...rows.map(({ length }) => length))} matrix ${rows.map((row, i) => `row ${i + 1}: ${row.join(', ')}`).join('; ')}, end matrix`,
  equations: (lines) => lines.map((line, i) => `line ${i + 1}: ${line}`).join('; '),
  cases: (lines) => `${lines.length} cases, ${lines.map((line, i) => `case ${i + 1}: ${line}`).join('; ')}, end cases`,
  accents: { '\u0302': 'hat', '\u0303': 'tilde', '\u0304': 'bar', '\u0305': 'bar', '\u0307': 'dot', '\u0308': 'double dot', '\u20db': 'triple dot', '\u030c': 'check', '\u0301': 'acute', '\u0300': 'grave', '\u0306': 'breve', '\u20d7': 'vector',
    '\u20d6': 'left arrow', '\u030a': 'ring' },
  above: (base, over) => `${base} with ${over} above`,
  below: (base, under) => `${base} with ${under} below`,
  bar: (base, top) => (top ? `${base} bar` : `${base} underlined`),
  crossed: 'crossed out',
  capital: 'capital',
  scripts: { bold: 'bold', script: 'script', fraktur: 'fraktur', doubleStruck: 'double-struck' },
  functions: { sin: 'sine', cos: 'cosine', tan: 'tangent', cot: 'cotangent', sec: 'secant', csc: 'cosecant', arcsin: 'arc sine', arccos: 'arc cosine', arctan: 'arc tangent', sinh: 'hyperbolic sine', cosh: 'hyperbolic cosine',
    tanh: 'hyperbolic tangent', log: 'log', ln: 'natural log', lim: 'the limit', max: 'the maximum', min: 'the minimum', sup: 'the supremum', inf: 'the infimum', exp: 'e to the', det: 'the determinant' },
  empty: 'blank',
};

export function toSpeech({ lines }: Equation, words: MathWords = ENGLISH): string {
  const all = (row: Row): string => row.map(one).filter(Boolean).join(' ') || words.empty;
  const one = (node: MathNode): string => (node.type === 'run' ? run(node) : isStructure(node) ? structure(node) : '');

  const run = ({ text, normal, style, script = 'roman' }: MathRun): string => {
    if (normal) return text.trim();
    const isName = style === 'plain' && /^[A-Za-z]{2,}$/.test(text);
    if (isName) return entryOf(words.functions, text) ?? text;
    return (text.match(/\p{Nd}+(?:[.,]\p{Nd}+)*|[^\s\u200b\u2061-\u2064]/gu) ?? []).map((each) => {
      const known = plainLetter(each), letter = known?.letter ?? each, own = known?.look ?? { style: style ?? 'italic', script };
      const spoken = entryOf(words.characters, letter) ?? spelled(letter);
      if (!/\p{L}/u.test(letter)) return spoken;
      const kind = own.script === 'roman' || own.script === 'sansSerif' || own.script === 'monospace' ? undefined : words.scripts[own.script];
      return [/^bold/.test(own.style) && words.scripts.bold, kind, spoken].filter(Boolean).join(' ');
    }).join(' ');
  };
  const spelled = (letter: string): string => {
    const name = letter.codePointAt(0)! > 0x24f || classOf(letter) !== 'ordinary' ? nameOf(letter)?.replace(/^var/, '') : undefined;
    if (name) return /^[A-Z]/.test(name) ? `${words.capital} ${name.toLowerCase()}` : name;
    return /^\p{Lu}$/u.test(letter) ? `${words.capital} ${letter}` : letter;
  };

  const isShort = (row: Row): boolean => [...nodesIn(row)].length <= 1 && row.every((node) => node.type === 'run' && Array.from(node.text).length <= 3 && !/[+−=<>-]/.test(node.text));
  const raised = (row: Row): string => {
    const text = all(row);
    return text === '2' ? words.squared : text === '3' ? words.cubed : /^(prime|double prime|triple prime|degrees|dagger|times)$/.test(text) ? text.replace('times', 'star') : words.power(text);
  };

  const structure = (node: Structure): string => {
    switch (node.type) {
      case 'fraction': {
        const [top, bottom] = [all(node.numerator), all(node.denominator)];
        if (node.kind === 'noBar') return words.choose(top, bottom);
        return isShort(node.numerator) && isShort(node.denominator) ? `${top} ${words.over} ${bottom}` : words.fraction(top, bottom);
      }
      case 'radical': return words.root(all(node.base), isHiddenPart(node, 0) || !node.degree.length ? undefined : all(node.degree));
      case 'script': return [all(node.base), node.sub && words.sub(all(node.sub)), node.sup && raised(node.sup)].filter(Boolean).join(' ');
      case 'preScript': return `${words.preScripts(node.sub.length ? all(node.sub) : '', node.sup.length ? all(node.sup) : '')} ${all(node.base)}`;
      case 'nary': {
        const sign = entryOf(words.characters, node.operator ?? '∫') ?? spelled(node.operator ?? '∫'), limit = (i: 0 | 1, row: Row): string | undefined => (isHiddenPart(node, i) || !row.length ? undefined : all(row));
        return `${words.large(sign, limit(0, node.sub), limit(1, node.sup))} ${words.of} ${all(node.base)}`;
      }
      case 'delimiter': {
        const { open = '(', close = ')', separator = '|', parts } = node, [first] = parts, [only] = first ?? [], isAlone = parts.length === 1 && first!.length === 1;
        if (isAlone && only!.type === 'array' && !close) return words.cases(only!.rows.map((row) => all(row)));
        if (isAlone && (only!.type === 'matrix' || (only!.type === 'fraction' && only!.kind === 'noBar'))) return one(only!);
        const inner = parts.map(all).join(` ${entryOf(words.characters, separator) ?? separator} `);
        if (open === '|' && close === '|') return words.absolute(inner);
        return [open && (entryOf(words.characters, open) ?? open), inner, close && (entryOf(words.characters, close) ?? close)].filter(Boolean).join(' ');
      }
      case 'matrix': return words.matrix(node.rows.map((row) => row.map(all)));
      case 'array': return node.rows.length === 1 ? all(node.rows[0]!) : words.equations(node.rows.map((row) => all(row)));
      case 'accent': return `${all(node.base)} ${entryOf(words.accents, markOf(node.mark ?? '\u0302')) ?? node.mark}`;
      case 'bar': return words.bar(all(node.base), node.position === 'top');
      case 'borderBox': return node.strikeHorizontal || node.strikeVertical || node.strikeUp || node.strikeDown ? `${all(node.base)} ${words.crossed}` : all(node.base);
      case 'function': return `${all(node.name)} ${words.of} ${all(node.base)}`;
      case 'limit': {
        const isLimit = node.position === 'below' && node.base.length === 1 && node.base[0]!.type === 'run' && node.base[0]!.style === 'plain';
        return isLimit ? words.limit(all(node.base), all(node.limit)) : (node.position === 'below' ? words.below : words.above)(all(node.base), all(node.limit));
      }
      case 'group': return classOf(node.mark ?? '⏟') === 'relation' ? (node.position === 'top' ? words.below : words.above)(spelled(node.mark!), all(node.base)) : all(node.base);
      case 'phantom': return node.show === false ? '' : all(node.base);
      case 'box': return all(node.base);
    }
  };

  // Marks for lining things up say nothing.
  const text = lines.map((line) => all(line)).join(', ');
  return text.replace(/ & /g, ' ').replace(/(^| )& ?/g, '$1').replace(/\s+/g, ' ').trim();
}
