// UnicodeMath in tokens. They come from text, or from a row in which someone has typed: what is built there already, and
// words, are tokens too. Brackets are matched here, so that the reader never has to go back.
import { entryOf } from '../../entries.ts';
import { BRACKETS, classOf, hasLetterForms, plainLetter } from '../characters.ts';
import type { MathNode, MathRun, Row } from '../model.ts';
import { ABOVE, BEGIN, BELOW, END, LEFT, OF, OVER, RIGHT, SEPARATOR, SIGN_NAMES } from './signs.ts';
import { ACCENTS, characterNamed } from './symbols.ts';

export type Look = Omit<MathRun, 'type' | 'text' | 'within'>;

export interface Token {
  readonly text: string;                   // a character; empty for an object
  readonly look: Look;
  readonly node?: MathNode;                // what is not text: a structure, words
  readonly plain?: boolean;                // it stands for itself: \/
  readonly bracket?: string;               // it opens or closes, with this character or with none
  match?: number;                          // where its other bracket is
  readonly closes?: boolean;
  readonly italic?: boolean;               // it says so itself, so it is no letter of a function's name
}

const EXACT = /[\u{1d434}-\u{1d467}\u{1d6e2}-\u{1d71b}ℎ]/u; // letters that are italic by themselves: then the others are upright

export function tokensOf(source: string | Row, exact = false): Token[] {
  const tokens: Token[] = [], nodes: Row = typeof source === 'string' ? [{ type: 'run', text: source.replace(/\r\n?|\n/g, '\v') }] : source;
  const isExact = exact || (typeof source === 'string' && EXACT.test(source));
  for (const node of nodes) {
    if (node.type !== 'run' || node.normal || node.literal || node.within || node.inside) {
      tokens.push({ text: '', look: {}, node });
      continue;
    }
    const { type: _, text, ...look } = node;
    read(text, look, isExact, tokens);
  }
  return matched(tokens);
}

function read(text: string, look: Look, isExact: boolean, tokens: Token[]): void {
  const characters = Array.from(text);
  for (let i = 0; i < characters.length; i++) {
    const character = characters[i]!;
    if (character === '\\') {
      const name = /^[A-Za-z]+/.exec(characters.slice(i + 1, i + 40).join(''))?.[0], next = characters[i + 1];
      if (name) {
        const known = entryOf(SIGN_NAMES, name) ?? entryOf(ACCENTS, name) ?? characterNamed(name);
        if (known) {
          i += name.length + (characters[i + name.length + 1] === ' ' ? 1 : 0);
          tokens.push(signToken(known, look));
          continue;
        }
      } else if (next !== undefined) {
        i++;
        tokens.push({ text: next, look, plain: true });
        continue;
      }
    }
    if (character === '"') {
      let end = i + 1;
      while (end < characters.length && (characters[end] !== '"' || characters[end - 1] === '\\')) end++;
      if (end < characters.length) {
        tokens.push({ text: '', look, node: { type: 'run', text: characters.slice(i + 1, end).join('').replaceAll('\\"', '"'), normal: true, ...(look.look && { look: look.look }) } });
        i = end;
        continue;
      }
    }
    if (character === LEFT || character === RIGHT) {
      const next = characters[i + 1], isBracket = next !== undefined && (/^[|‖/\\]$/.test(next) || /^(open|close)$/.test(classOf(next)));
      tokens.push({ text: character + (isBracket ? next : ''), look, bracket: isBracket ? next : '', ...(character === RIGHT && { closes: true }) });
      if (isBracket) i++;
      continue;
    }
    // A letter of a bold or a script alphabet is that letter, with a look.
    const styled = look.style || look.script ? undefined : plainLetter(character);
    if (styled) tokens.push({ text: styled.letter, look: { ...look, ...(styled.look.style !== 'italic' && { style: styled.look.style }), ...(styled.look.script !== 'roman' && { script: styled.look.script }) },
      ...(isExact && styled.look.style === 'italic' && { italic: true }) });
    else tokens.push(signToken(character, isExact && /[\p{L}∂∇]/u.test(character) && hasLetterForms(character) ? { ...look, style: 'plain' } : look));
  }
}

const isPipe = (character: string): boolean => entryOf(BRACKETS, character) === character;

function signToken(text: string, look: Look): Token {
  if (text === LEFT || text === RIGHT) return { text, look, bracket: '', ...(text === RIGHT && { closes: true }) };
  const kind = classOf(text);
  if (text === BEGIN || kind === 'open') return { text, look, bracket: text };
  if (text === END || kind === 'close') return { text, look, bracket: text, closes: true };
  return isPipe(text) ? { text, look, bracket: text } : { text, look };
}

// Each bracket is told where its other one is. Any that opens may be closed by any that closes, as in [0, 1), but those
// that are not seen close only each other. A line that opens where a value may begin closes at the next one like it.
function matched(tokens: Token[]): Token[] {
  const open: number[] = [];
  const close = (from: number, to: number): void => {
    tokens[from]!.match = to;
    tokens[to] = { ...tokens[to]!, closes: true, match: from };
  };
  tokens.forEach((token, i) => {
    if (token.bracket === undefined) return;
    if (isPipe(token.text)) {
      const at = open.at(-1), before = tokens[i - 1];
      const value = before !== undefined && (before.node !== undefined || before.closes === true || before.plain === true
        || (before.bracket === undefined && !/^(operator|binary|relation|punctuation|space)$/.test(classOf(before.text)) && !STARTERS.has(before.text)));
      if (at !== undefined && tokens[at]!.text === token.text && value) close(open.pop()!, i);
      else if (!value) open.push(i);
      return;
    }
    if (!token.closes) return void open.push(i);
    for (let at = open.length - 1; at >= 0; at--) {
      const other = tokens[open[at]!]!;
      if (isPipe(other.text)) continue;
      if ((other.text === BEGIN) !== (token.text === END)) return;
      close(open[at]!, i);
      open.length = at;
      return;
    }
  });
  return tokens;
}
const STARTERS = new Set([OVER, '¦', '⁄', '∕', '^', '_', BELOW, ABOVE, OF, SEPARATOR, '&', '@', '√', '∛', '∜', '\v']);
