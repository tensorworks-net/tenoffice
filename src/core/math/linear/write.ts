// An equation as a line of text, in UnicodeMath: x^2/(a+b), √x, ∑_(k=0)^n▒x_k. It is what one types in Word, and what
// people read who see only the text.
import { entryOf } from '../../entries.ts';
import { BRACKETS, classOf, markOf, plainLetter, styledLetter } from '../characters.ts';
import { isHiddenPart, isStructure, type Equation, type MathNode, type MathRun, type Phantom, type Row, type Structure } from '../model.ts';
import { ABOVE, APPLY, ARRAY, ATOP, BEGIN, BELOW, BORDER, BORDER_FLAGS, BOX, END, FUNCTIONS, GROUPS, LEFT, LINEAR, MATRIX, OF, OVER, OVERBAR, PHANTOMS, RIGHT, SEPARATOR, SKEWED,
  SPECIAL, UNDERBAR } from './signs.ts';

export interface LinearOptions {
  // So that all can be read back: upright letters are told from italic ones, and brackets that are only signs from others.
  readonly exact?: boolean;
}

// Words that say what they are, without the rest of it: with anything next to them they are read otherwise.
const WORD = /^(?:"[^"]*"|[\p{L}\p{M}]+|[\p{Nd}.,]*\p{Nd}|\p{Nd}+\p{L}+)$/u, ONE_LETTER = /^(?:.\p{M}*|\p{Nd}+(?:[.,]\p{Nd}+)*)$/u;
// Not with a $, for with that V8 does not find a letter of two units.
const ENDS_OPEN = /[\p{L}\p{N}](?![^])/u, STARTS_WORD = /^[\p{L}\p{N}\p{M}]/u, GOES_ON = /^[.,]\p{Nd}/u;

export function toLinear(source: Equation | Row, { exact = false }: LinearOptions = {}): string {
  // What is inside is asked for more than once, to see whether it needs brackets, and so at every level.
  const known = new Map<Row, string>();
  const all = (row: Row): string => {
    let text = known.get(row);
    if (text === undefined) known.set(row, (text = written(row)));
    return text;
  };
  const written = (row: Row): string => {
    let text = '', open = false;             // it ends with an argument that would take more in
    row.forEach((node) => {
      const own = one(node);
      if (!own) return;
      const alone = node.type === 'fraction' && STARTS_WORD.test(own);
      if ((open && (STARTS_WORD.test(own) || GOES_ON.test(own))) || (alone && ENDS_OPEN.test(text))) text += ' ';
      text += own;
      open = isStructure(node) && ENDS_OPEN.test(own);
    });
    return text;
  };
  const one = (node: MathNode): string => (node.type === 'run' ? run(node) : isStructure(node) ? structure(node) : '');

  const run = ({ text, normal, style = 'italic', script = 'roman' }: MathRun): string => {
    if (normal) return `"${text.replaceAll('"', '\\"')}"`;
    const isUsual = !exact && script === 'roman' && (style === 'italic' || style === 'plain');
    return Array.from(text, (character) => {
      if (character === '\v') return '\n';
      if (SPECIAL.test(character) || (exact && (classOf(character) === 'open' || classOf(character) === 'close' || classOf(character) === 'operator' || /^[| \u2061]$/.test(character)))) return `\\${character}`;
      return isUsual ? ordinary(character) : styledLetter(character, style, script);
    }).join('');
  };
  const ordinary = (character: string): string => {
    const known = plainLetter(character);
    return known?.look.script === 'roman' && known.look.style === 'italic' ? known.letter : character;
  };

  // In brackets that go away when it is built, unless it is one word, or one sign.
  const argument = (row: Row): string => {
    const text = all(row);
    return row.every(({ type }) => type !== 'delimiter') && (WORD.test(text) || (/^[^\s()[\]{}]$/u.test(text) && !SPECIAL.test(text))) ? text : `(${text})`;
  };
  // Above and below a bar there may be scripts and a root too.
  const side = (row: Row): string => {
    const text = all(row), isPlain = row.every((node) => node.type === 'script' || (node.type === 'run' && WORD.test(all([node])))) || (row.length === 1 && row[0]!.type === 'radical');
    return row.length && isPlain && !text.includes(' ') ? text : argument(row);
  };
  // What scripts and accents are of: one letter, a number, or something in brackets.
  const base = (row: Row): string => {
    const text = all(row), [only] = row;
    return ONE_LETTER.test(text) || (row.length === 1 && only?.type === 'delimiter') || (isName(row) && FUNCTIONS.has(text)) ? text : `${BEGIN}${text}${END}`;
  };
  // What a function or a sum is of: as it stands, for brackets around it are its own.
  const operand = (row: Row): string => {
    const text = all(row);
    return !text || WORD.test(text) || row.length === 1 && isStructure(row[0]) && !/^(function|fraction)$/.test(row[0].type) ? text : `${BEGIN}${text}${END}`;
  };
  const scripts = (sub: string | undefined, sup: string | undefined): string => (sub === undefined ? '' : `_${sub}`) + (sup === undefined ? '' : `^${sup}`);

  const structure = (node: Structure): string => {
    switch (node.type) {
      case 'fraction': {
        const sign = { bar: OVER, noBar: ATOP, skewed: SKEWED, linear: LINEAR }[node.kind ?? 'bar'];
        return `${side(node.numerator)}${sign}${side(node.denominator)}`;
      }
      case 'radical': {
        const degree = isHiddenPart(node, 0) ? '' : all(node.degree);
        return degree ? `√(${degree}&${all(node.base)})` : `√${argument(node.base)}`;
      }
      case 'script': return `${base(node.base)}${scripts(node.sub && argument(node.sub), node.sup && argument(node.sup))}`;
      case 'preScript': return `(${scripts(argument(node.sub), argument(node.sup))})${operand(node.base)}`;
      case 'nary': {
        const limits = scripts(isHiddenPart(node, 0) || !node.sub.length ? undefined : argument(node.sub), isHiddenPart(node, 1) || !node.sup.length ? undefined : argument(node.sup));
        return `${node.operator ?? '∫'}${limits}${node.base.length ? `${OF}${operand(node.base)}` : ''}`;
      }
      case 'delimiter': return delimited(node.open ?? '(', node.parts.map(all).join(node.separator === undefined || node.separator === '|' ? SEPARATOR : node.separator), node.close ?? ')');
      case 'matrix': return `${MATRIX}(${node.rows.map((row) => row.map(all).join('&')).join('@')})`;
      case 'array': return node.rows.length === 1 && node.fillLine ? all(node.rows[0]!) : `${ARRAY}(${node.rows.map(all).join('@')})`;
      case 'accent': {
        const text = all(node.base);
        return `${ONE_LETTER.test(text) ? text : `(${text})`}${markOf(node.mark ?? '\u0302')}`;
      }
      case 'bar': return `${node.position === 'top' ? OVERBAR : UNDERBAR}${argument(node.base)}`;
      case 'box': return `${BOX}${bracketed(all(node.base))}`;
      case 'borderBox': {
        const flags = BORDER_FLAGS.reduce((sum, name, i) => sum + (node[name] ? 2 ** i : 0), 0);
        return `${BORDER}(${flags ? `${flags}&` : ''}${all(node.base)})`;
      }
      case 'function': {
        const name = all(node.name), text = operand(node.base);
        const isKnown = FUNCTIONS.has(/^\p{L}*/u.exec(name)![0]);
        return !isKnown ? `${name}${APPLY}${text}` : `${name}${STARTS_WORD.test(text) || !/^[([{|]/.test(text) ? ' ' : ''}${text}`;
      }
      case 'limit': {
        const below = node.position === 'below', [brace] = node.base; // braces have their labels as scripts
        const isLabel = node.base.length === 1 && brace?.type === 'group' && Object.hasOwn(GROUPS, (brace.mark ?? '⏟')) && (brace.position === 'top') !== below;
        return isLabel ? `${one(brace)}${below ? '_' : '^'}${argument(node.limit)}` : `${base(node.base)}${below ? BELOW : ABOVE}${argument(node.limit)}`;
      }
      case 'group': {
        const { mark = '⏟', position = 'bottom' } = node;
        return classOf(mark) === 'relation' ? `${mark}${position === 'top' ? BELOW : ABOVE}${argument(node.base)}` : `${mark}${bracketed(all(node.base))}`;
      }
      case 'phantom': return `${phantomSign(node)}${bracketed(all(node.base))}`;
    }
  };
  const bracketed = (text: string): string => `(${text})`;

  return Array.isArray(source) ? all(source as Row) : (source as Equation).lines.map(all).join('');
}

const isName = (row: Row): boolean => row.length === 1 && row[0]!.type === 'run' && (row[0]!.style === 'plain' || row[0]!.normal === true);

function delimited(open: string, text: string, close: string): string {
  const isPair = entryOf(BRACKETS, open) === close && open !== close, isBar = open === close && entryOf(BRACKETS, open) === close && !text.includes(open);
  if (isPair || isBar) return `${open}${text}${close}`;
  const left = !open ? LEFT : classOf(open) === 'open' ? open : `${LEFT}${open}`, right = !close ? RIGHT : classOf(close) === 'close' ? close : `${RIGHT}${close}`;
  return `${left}${text}${right}`;
}

function phantomSign({ show = true, zeroWidth = false, zeroAscent = false, zeroDescent = false }: Phantom): string {
  const found = Object.entries(PHANTOMS).find(([, flags]) => (flags.show ?? true) === show && (flags.zeroWidth ?? false) === zeroWidth
    && (flags.zeroAscent ?? false) === zeroAscent && (flags.zeroDescent ?? false) === zeroDescent);
  return found?.[0] ?? (show ? BOX : '⟡');
}
