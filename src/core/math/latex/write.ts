// An equation in LaTeX, with what amsmath and amssymb add to it. All of the structure is there; how wide things are, and the
// colors, are not.
import { entryOf } from '../../entries.ts';
import { BRACKETS, classOf, markOf, plainLetter } from '../characters.ts';
import { isHiddenPart, isStructure, type Equation, type LetterScript, type LetterStyle, type MathNode, type MathRun, type Matrix, type Row, type Structure } from '../model.ts';
import { accentName, nameOf } from '../linear/symbols.ts';
import { ARROWS, ENVIRONMENTS, FUNCTION_COMMANDS, LETTERS, OVER_AND_UNDER, SPACE_COMMANDS } from './tables.ts';

export function toLatex(source: Equation | Row): string {
  if (Array.isArray(source)) return row(source as Row);
  const lines = (source as Equation).lines.map(row).join('').split('\n').filter((line, i, all) => line.trim() || i < all.length - 1);
  return lines.length > 1 ? `\\begin{gathered}${lines.join(' \\\\ ')}\\end{gathered}` : lines[0] ?? '';
}

const row = (nodes: Row): string => together(nodes.map(node));
const braced = (nodes: Row): string => `{${row(nodes)}}`;

// Commands of letters end before the next letter with a space, and look better so before a number.
function together(pieces: readonly string[]): string {
  let text = '';
  for (const piece of pieces) text += /\\[A-Za-z]+$/.test(text) && /^[A-Za-z0-9]/.test(piece) ? ` ${piece}` : piece;
  return text;
}

const node = (one: MathNode): string => (one.type === 'run' ? run(one) : isStructure(one) ? structure(one) : '');

// ---- letters ----

const ESCAPED: Readonly<Record<string, string>> = { '#': '\\#', $: '\\$', '%': '\\%', '&': '&', _: '\\_', '{': '\\{', '}': '\\}', '^': '\\hat{}', '~': '\\sim ', '\\': '\\backslash ', '−': '-', '∗': '*', '′': "'",
  '⋅': '\\cdot ', '|': '|', '\v': '\n', '\u2061': '', '\u2062': '', '\u2063': '', '\u2064': '', '\u200b': '' };
const SPACES = new Map([...SPACE_COMMANDS].reverse().filter(([, character]) => character).map(([command, character]) => [character, `\\${command}`]));

function character(text: string): string {
  const escaped = entryOf(ESCAPED, text) ?? SPACES.get(text);
  if (escaped !== undefined) return escaped;
  const name = text.codePointAt(0)! > 126 ? nameOf(text) : undefined;
  return name ? `\\${name}` : text;
}
const textMode = (text: string): string => text.replace(/[#$%&_{}]/g, '\\$&').replace(/\\(?![#$%&_{}])/g, '\\textbackslash{}').replace(/\^/g, '\\^{}').replace(/~/g, '\\~{}').replace(/\v/g, ' ');

const commandFor = (style: LetterStyle, script: LetterScript): string | undefined => {
  if (script === 'roman' && style === 'italic') return undefined;
  const same = (command: string): boolean => (entryOf(LETTERS, command)!.script ?? 'roman') === script && entryOf(LETTERS, command)!.style === style;
  const commands = Object.keys(LETTERS);
  return commands.find(same) ?? commands.find((command) => (entryOf(LETTERS, command)!.script ?? 'roman') === script);
};

function run({ text, normal, style = 'italic', script = 'roman' }: MathRun): string {
  if (normal) return `\\text{${textMode(text)}}`;
  const pieces: string[] = [];
  let command: string | undefined, letters: string[] = [];
  const finish = (): void => {
    if (letters.length) pieces.push(command ? `\\${command}{${together(letters)}}` : together(letters));
    letters = [];
  };
  for (const each of text) {
    const known = plainLetter(each), letter = known?.letter ?? each, isLetter = /[\p{L}\p{Nd}]/u.test(letter);
    const own = !isLetter ? undefined : known ? commandFor(known.look.style, known.look.script) : /\p{Nd}/u.test(letter) && (script === 'roman' && (style === 'italic' || style === 'plain')) ? undefined : commandFor(style, script);
    if (own !== command) finish();
    command = own;
    letters.push(character(letter));
  }
  finish();
  return together(pieces);
}

// ---- structures ----

// The name of a function, or what is in one; nothing if it is more than a name.
function functionName(name: Row): string | undefined {
  const [only] = name;
  if (name.length !== 1 || only?.type !== 'run' || !/^[A-Za-z ]+$/.test(only.text)) return undefined;
  const text = only.text.trim();
  return FUNCTION_COMMANDS.has(text) ? `\\${text}` : `\\operatorname{${text}}`;
}
function functionText(name: Row): string {
  const [only] = name;
  if (name.length === 1 && only?.type === 'limit' && only.position === 'below') return `${functionName(only.base) ?? row(only.base)}_${braced(only.limit)}`;
  if (name.length === 1 && only?.type === 'script') return `${functionText(only.base)}${scripts(only.sub, only.sup)}`;
  return functionName(name) ?? row(name);
}

const scripts = (sub: Row | undefined, sup: Row | undefined): string => (sub ? `_${braced(sub)}` : '') + (sup ? `^${braced(sup)}` : '');
const isSingle = (nodes: Row): boolean => nodes.length === 1 && ((nodes[0]!.type === 'run' && !nodes[0]!.normal && Array.from(nodes[0]!.text).length === 1) || nodes[0]!.type === 'delimiter');
const base = (nodes: Row): string => (isSingle(nodes) ? row(nodes) : braced(nodes));

const BRACKET_NAMES: Readonly<Record<string, string>> = { '': '.', '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|', '/': '/', '\\': '\\backslash' };
const bracket = (text: string): string => entryOf(BRACKET_NAMES, text) ?? (nameOf(text) && !/[()[\]]/.test(text) ? `\\${nameOf(text)}` : text);

const FRACTIONS = { bar: 'frac', noBar: 'genfrac', skewed: 'sfrac', linear: '' } as const;

const cells = (matrix: Matrix): string => matrix.rows.map((cellsOf) => cellsOf.map(row).join(' & ')).join(' \\\\ ');
function matrixText(matrix: Matrix, name: string): string {
  const aligns = (matrix.columns ?? []).flatMap(({ count = 1, align = 'center' }) => Array.from({ length: Math.min(count, 64) }, () => align[0]!));
  if (name === 'matrix' && aligns.some((align) => align !== 'c')) return `\\begin{array}{${aligns.join('')}}${cells(matrix)}\\end{array}`;
  return `\\begin{${name}}${cells(matrix)}\\end{${name}}`;
}

function delimiterText({ open = '(', close = ')', separator = '|', parts }: Extract<Structure, { type: 'delimiter' }>): string {
  const [first] = parts, inner = first?.length === 1 && parts.length === 1 ? first[0] : undefined;
  if (inner?.type === 'matrix') {
    const name = Object.keys(ENVIRONMENTS).find((each) => entryOf(ENVIRONMENTS, each)!.open === open && entryOf(ENVIRONMENTS, each)!.close === close && each !== 'cases' && /matrix$/.test(each));
    if (name) return matrixText(inner, name);
  }
  if (inner?.type === 'array' && open === '{' && !close) return `\\begin{cases}${inner.rows.map((each) => row(each).replace('&', ' & ')).join(' \\\\ ')}\\end{cases}`;
  if (inner?.type === 'fraction' && inner.kind === 'noBar' && open === '(' && close === ')') return `\\binom${braced(inner.numerator)}${braced(inner.denominator)}`;
  const isPlain = entryOf(BRACKETS, open) === close && parts.every((part) => part.every((each) => each.type === 'run' || (each.type === 'script' && !each.base.some(isStructure))));
  const between = isPlain ? (separator === '|' ? '\\mid' : character(separator)) : `\\middle${bracket(separator)}`;
  return together([`${isPlain ? '' : '\\left'}${bracket(open)}`, ...parts.flatMap((part, i) => [...(i ? [between] : []), row(part)]), `${isPlain ? '' : '\\right'}${bracket(close)}`]);
}

function structure(one: Structure): string {
  switch (one.type) {
    case 'fraction': {
      const { kind = 'bar', numerator, denominator } = one;
      if (kind === 'linear') return `${braced(numerator)}/${braced(denominator)}`;
      return `\\${FRACTIONS[kind]}${kind === 'noBar' ? '{}{}{0pt}{}' : ''}${braced(numerator)}${braced(denominator)}`;
    }
    case 'radical': return isHiddenPart(one, 0) || !one.degree.length ? `\\sqrt${braced(one.base)}` : `\\sqrt[${row(one.degree)}]${braced(one.base)}`;
    case 'script': return `${base(one.base)}${scripts(one.sub, one.sup)}`;
    case 'preScript': return `{}${scripts(one.sub, one.sup)}${row(one.base)}`;
    case 'nary': {
      const { operator = '∫', limits } = one, where = limits && (limits === 'stacked' ? '\\limits' : '\\nolimits');
      const [sub, sup] = [isHiddenPart(one, 0) || !one.sub.length ? undefined : one.sub, isHiddenPart(one, 1) || !one.sup.length ? undefined : one.sup];
      const usual = classOf(operator) === 'operator' && (/^[∫-∳]$/.test(operator) ? 'beside' : 'stacked');
      return together([`${character(operator)}${limits && limits !== usual && (sub || sup) ? where : ''}${scripts(sub, sup)}`, ' ', row(one.base)]);
    }
    case 'delimiter': return delimiterText(one);
    case 'matrix': return matrixText(one, 'matrix');
    case 'array': return `\\begin{aligned}${one.rows.map(row).join(' \\\\ ')}\\end{aligned}`;
    case 'accent': {
      const mark = markOf(one.mark ?? '\u0302'), name = accentName(mark), isWide = !isSingle(one.base);
      if (!name) return `\\overset{${mark.replace(/^\p{M}/u, '\u25cc$&')}}${braced(one.base)}`;
      return `\\${isWide && (name === 'hat' || name === 'tilde') ? `wide${name}` : isWide && name === 'vec' ? 'overrightarrow' : isWide && name === 'bar' ? 'overline' : name}${braced(one.base)}`;
    }
    case 'bar': return `\\${one.position === 'top' ? 'overline' : 'underline'}${braced(one.base)}`;
    case 'box': return one.operator ? `\\mathbin${braced(one.base)}` : braced(one.base);
    case 'borderBox': {
      const { strikeUp, strikeDown, hideTop, hideBottom, hideLeft, hideRight } = one, isBare = hideTop && hideBottom && hideLeft && hideRight;
      const struck = strikeUp || strikeDown ? `\\${strikeUp && strikeDown ? 'xcancel' : strikeUp ? 'cancel' : 'bcancel'}${braced(one.base)}` : row(one.base);
      return isBare ? struck : `\\boxed{${struck}}`;
    }
    case 'function': return `${functionText(one.name)}${one.base[0]?.type === 'delimiter' ? '' : ' '}${row(one.base)}`;
    case 'limit': {
      const [only] = one.base, isBrace = only?.type === 'group' && one.base.length === 1;
      if (isBrace) return `${structure(only)}${one.position === 'below' ? '_' : '^'}${braced(one.limit)}`;
      return `\\${one.position === 'below' ? 'underset' : 'overset'}${braced(one.limit)}${braced(one.base)}`;
    }
    case 'group': {
      const { mark = '⏟', position = 'bottom' } = one, name = Object.keys(OVER_AND_UNDER).find((each) => entryOf(OVER_AND_UNDER, each)!.mark === mark);
      if (name) return `\\${name}${braced(one.base)}`;
      const arrow = Object.keys(ARROWS).find((each) => entryOf(ARROWS, each) === mark);
      if (arrow) return `\\${arrow}${position === 'top' ? `[${row(one.base)}]{}` : braced(one.base)}`;
      return `\\${position === 'top' ? 'overset' : 'underset'}{${character(mark)}}${braced(one.base)}`;
    }
    case 'phantom': {
      const { show = true, zeroWidth, zeroAscent, zeroDescent } = one;
      if (show) return zeroAscent || zeroDescent ? `\\smash${zeroAscent && zeroDescent ? '' : zeroAscent ? '[t]' : '[b]'}${braced(one.base)}` : braced(one.base);
      return `\\${zeroWidth ? 'vphantom' : zeroAscent && zeroDescent ? 'hphantom' : 'phantom'}${braced(one.base)}`;
    }
  }
}
