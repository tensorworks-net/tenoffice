// An equation in StarMath, the language LibreOffice has people type formulas in. It keeps that beside the MathML of a
// formula and believes it, while of MathML it loses accents, brackets that have no other side, and lines over letters.
//
// Every operator there has something on both of its sides, or the formula shows a question mark: {} is nothing.
import { entryOf } from '../../entries.ts';
import { maxOf } from '../../lists.ts';
import { BRACKETS, classOf, isIntegral, markOf, plainLetter, styledLetter } from '../characters.ts';
import { accentName } from '../linear/symbols.ts';
import { isHiddenPart, isStructure, type Delimiter, type Equation, type EquationArray, type LetterStyle, type MathNode, type MathRun, type Nary, type Row, type Structure } from '../model.ts';
import { BRACKET_NAMES, MARKS, OPERATORS, SIGNS, SYMBOLS } from './tables.ts';

export const toStarMath = ({ lines }: Equation): string => lines.map(row).join(' newline ');

interface Token {
  readonly text: string;
  readonly takes?: 'both' | 'right';       // what an operator needs beside it; with 'right' it may have something on the left too
}

const group = (nodes: Row): string => `{${row(nodes)}}`;
const term = (text: string): Token => ({ text });
const quoted = (text: string): Token => term(`"${text.replace(/["\\]/g, '\\$&')}"`);
const isShown = (part: Row | undefined): part is Row => part !== undefined && part.length > 0;

function row(nodes: Row): string {
  const pieces: string[] = [];
  let isMissing = true; // something for the next operator to stand after
  for (const { text, takes } of nodes.flatMap(tokens)) {
    if (takes === 'both' && isMissing) pieces.push('{}');
    pieces.push(text);
    isMissing = takes !== undefined || text === 'newline';
  }
  if (isMissing && pieces.length) pieces.push('{}');
  return pieces.join(' ');
}

const tokens = (node: MathNode): readonly Token[] => (node.type === 'run' ? run(node) : isStructure(node) ? [term(structure(node))] : []);

// ---- letters ----

const FACES: Readonly<Record<LetterStyle, string>> = { italic: '', plain: 'nitalic ', bold: 'bold nitalic ', boldItalic: 'bold ' };

function run({ text, normal, style = 'italic', script = 'roman' }: MathRun): readonly Token[] {
  if (normal) return text.split('\v').flatMap((words, i) => [...(i ? [term('newline')] : []), ...(words ? [quoted(words)] : [])]);
  return (text.match(/\d+([.,]\d+)*|[^]/gu) ?? []).map((piece): Token => {
    if (/^\d/.test(piece)) return term(`${style === 'bold' || style === 'boldItalic' ? 'bold ' : ''}${piece}`);
    const known = plainLetter(piece), letter = known?.letter ?? piece, look = known?.look ?? { style, script };
    if (look.script !== 'roman') return quoted(known ? piece : styledLetter(letter, look.style, look.script));
    if (/\p{L}/u.test(letter)) return term(`${FACES[look.style]}${letter}`);
    return sign(letter);
  });
}

function sign(character: string): Token {
  const symbol = entryOf(SYMBOLS, character), operator = entryOf(OPERATORS, character);
  if (symbol !== undefined) return term(symbol);
  if (operator !== undefined) return { text: operator, takes: classOf(character) === 'relation' || !SIGNS.has(character) ? 'both' : 'right' };
  return classOf(character) === 'space' ? term('`') : quoted(character);
}

// ---- structures ----

const scripts = (sub: Row | undefined, sup: Row | undefined): string => (isShown(sub) ? `_${group(sub)}` : '') + (isShown(sup) ? `^${group(sup)}` : '');

function structure(one: Structure): string {
  switch (one.type) {
    case 'fraction': {
      const { kind = 'bar', numerator, denominator } = one;
      return kind === 'noBar' ? `binom ${group(numerator)} ${group(denominator)}` : `{${group(numerator)} ${FRACTIONS[kind]} ${group(denominator)}}`;
    }
    case 'radical': return isHiddenPart(one, 0) || !one.degree.length ? `sqrt ${group(one.base)}` : `nroot ${group(one.degree)} ${group(one.base)}`;
    case 'script': return `${group(one.base)}${scripts(one.sub, one.sup)}`;
    case 'preScript': return `${group(one.base)}${isShown(one.sub) ? ` lsub ${group(one.sub)}` : ''}${isShown(one.sup) ? ` lsup ${group(one.sup)}` : ''}`;
    case 'nary': return nary(one);
    case 'delimiter': return delimiter(one);
    case 'matrix': {
      const aligns = (one.columns ?? []).flatMap(({ count = 1, align = 'center' }) => Array.from({ length: Math.min(count, 64) }, () => align));
      return `matrix {${one.rows.map((cells) => cells.map((cell, i) => aligned(aligns[i], group(cell))).join(' # ')).join(' ## ')}}`;
    }
    case 'array': return array(one);
    case 'accent': {
      const mark = markOf(one.mark ?? '\u0302'), name = accentName(mark), [narrow, wide = narrow] = entryOf(MARKS, name ?? '') ?? [];
      const isSingle = one.base.length === 1 && one.base[0]!.type === 'run' && Array.from(one.base[0]!.text).length === 1;
      return narrow ? `{${isSingle ? narrow : wide} ${group(one.base)}}` : `{${group(one.base)} csup ${quoted(mark.replace(/^\p{M}/u, '\u00a0$&')).text}}`;
    }
    case 'bar': return `{${one.position === 'top' ? 'overline' : 'underline'} ${group(one.base)}}`;
    case 'borderBox': return one.strikeHorizontal || one.strikeUp || one.strikeDown ? `{overstrike ${group(one.base)}}` : group(one.base);
    case 'function': return `{${functionName(one.name)} ${group(one.base)}}`;
    case 'limit': {
      const { base, limit, position } = one, [only] = base, brace = base.length === 1 && only?.type === 'group' ? entryOf(BRACES, only.mark ?? '⏟') : undefined;
      if (brace) return `{${group((only as typeof only & { base: Row }).base)} ${brace} ${group(limit)}}`;
      return `{${functionName(base)} ${position === 'below' ? 'csub' : 'csup'} ${group(limit)}}`;
    }
    case 'group': {
      const { mark = '⏟', position = 'bottom', base } = one, brace = entryOf(BRACES, mark);
      return brace ? `{${group(base)} ${brace} {}}` : `{${group(base)} ${position === 'top' ? 'csup' : 'csub'} ${quoted(mark).text}}`;
    }
    case 'phantom': return one.show === false ? `{phantom ${group(one.base)}}` : group(one.base);
    case 'box': return group(one.base);
  }
}
const FRACTIONS = { bar: 'over', skewed: 'wideslash', linear: '/' } as const;
const BRACES: Readonly<Record<string, string>> = { '⏟': 'underbrace', '⏞': 'overbrace' };
const ALIGNS: Readonly<Record<string, string>> = { left: 'alignl ', right: 'alignr ' };
const aligned = (align: string | undefined, text: string): string => (entryOf(ALIGNS, align ?? '') ?? '') + text;

// In upright letters, with the room of a function around it.
function functionName(name: Row): string {
  const [only] = name;
  return name.length === 1 && only?.type === 'run' && /^[A-Za-z]+$/.test(only.text) && (only.normal || only.style === 'plain') ? `func ${only.text}` : group(name);
}

const LARGE: Readonly<Record<string, string>> = { '∑': 'sum', '∏': 'prod', '∐': 'coprod', '∫': 'int', '∬': 'iint', '∭': 'iiint', '∮': 'lint', '∯': 'llint', '∰': 'lllint' };

function nary(one: Nary): string {
  const { operator = '∫', limits = isIntegral(operator) ? 'beside' : 'stacked', base } = one, name = entryOf(LARGE, operator);
  const [sub, sup] = [isHiddenPart(one, 0) ? undefined : one.sub, isHiddenPart(one, 1) ? undefined : one.sup];
  const [below, above] = name ? ['from', 'to'] : ['csub', 'csup'];
  const around = limits === 'beside' ? scripts(sub, sup) : (isShown(sub) ? ` ${below} ${group(sub)}` : '') + (isShown(sup) ? ` ${above} ${group(sup)}` : '');
  return `{${name ?? `{size *1.5 ${quoted(operator).text}}`}${around} ${group(base)}}`;
}

function delimiter({ open = '(', close = ')', separator = '|', grow = true, parts }: Delimiter): string {
  const isFlat = parts.length === 1 && parts[0]!.every(({ type }) => type === 'run' || type === 'script');
  if ((isFlat || !grow) && entryOf(BRACKETS, open) === close && /[([]/.test(open)) return `${open}${row(parts[0] ?? [])}${close}`;
  const between = separator === '|' ? ' mline ' : ` ${sign(separator).text} `;
  return `left ${entryOf(BRACKET_NAMES, open) ?? 'none'} ${parts.map((part) => row(part) || '{}').join(between)} right ${entryOf(BRACKET_NAMES, close) ?? 'none'}`;
}

// An & lines the rows up: what is before it stands to the right, what is after it to the left.
function array({ rows }: EquationArray): string {
  const cells = rows.map(splitAtMarks), count = maxOf(cells.map(({ length }) => length));
  if (count < 2) return `stack {${rows.map(group).join(' # ')}}`;
  return `matrix {${cells.map((parts) => Array.from({ length: count }, (_, i) => aligned(i % 2 ? 'left' : 'right', group(parts[i] ?? []))).join(' # ')).join(' ## ')}}`;
}
function splitAtMarks(nodes: Row): readonly Row[] {
  const parts: MathNode[][] = [[]];
  for (const node of nodes) {
    if (node.type !== 'run') parts.at(-1)!.push(node);
    else for (const [i, text] of node.text.split('&').entries()) {
      if (i) parts.push([]);
      if (text) parts.at(-1)!.push({ ...node, text });
    }
  }
  return parts;
}
