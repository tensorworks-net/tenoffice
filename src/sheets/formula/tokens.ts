// A formula cut into its parts, in Excel's grammar. Nothing is lost or judged: the texts of the tokens put together are
// the formula, and what fits nowhere is a token of its own. What a space or a comma between two places means (what they
// share, both of them, or the next argument) is for the parser.
import { scanArea, scanPrefix, scanR1C1 } from '../refs.ts';

export type TokenType =
  | 'number' | 'text' | 'logical'
  | 'error'                                // '#N/A', and places that are lost: 'Sheet1!#REF!', '#REF!A1', '#REF!Total'
  | 'area'                                 // 'A1', '$A$1:B2', 'A:A', '1:3', with a sheet in front or not: parseArea reads it
  | 'name'                                 // of something defined, also "Sheet1!Total" and "[1]!Total"
  | 'function'                             // a name before a '('
  | 'table'                                // 'Table1[[#Headers],[Price]]', '[@Price]'
  | 'operator'                             // + - * / ^ & = <> < > <= >= % : and @ (one value) before, # (all that spilled) behind
  | '(' | ')' | '{' | '}' | ',' | ';'
  | 'space'
  | 'unknown';

export interface Token {
  readonly type: TokenType;
  readonly text: string;
  readonly at: number;
}

export interface TokenizeOptions {
  readonly r1c1?: boolean;                 // places are written as R1C1
}

const SPACE = /[ \t\r\n\u00a0\u3000]+/y;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
const TEXT = /"(?:[^"]|"")*"/y;
const NAME = /[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?\u30fb\uff65]*/uy;      // for Excel the middle dots of Japanese are letters
const QUOTED_NAME = /'(?:[^']|'')*'/y;     // the item of a DDE link
const ERROR =
  /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!)/iy;
const OPERATOR = /<=|>=|<>|[-+*/^&=<>%:@#]/y;
const BRACKET = /[(){},;]/y;
const ORIGIN = { row: 0, column: 0 };

export function tokenize(source: string, { r1c1 = false }: TokenizeOptions = {}): Token[] {
  const tokens: Token[] = [];
  const mayHavePrefix = source.includes('!');
  const match = (pattern: RegExp, from: number): number => {
    pattern.lastIndex = from;
    return pattern.test(source) ? pattern.lastIndex : from;
  };
  const areaEnd = (from: number): number => (r1c1 ? scanR1C1(source, from, ORIGIN) : scanArea(source, from))?.end ?? from;

  const closed = (from: number): number => bracketsEnd(source, from) ?? source.length;

  // Behind '#REF!' there may be what was looked for in a sheet that is gone: '#REF!A1', '#REF!Total'.
  const lostEnd = (from: number): number => Math.max(areaEnd(from), match(NAME, from));

  // What can stand behind a sheet's name, or without one. Gives the type and where it ends.
  const operand = (from: number): readonly [TokenType, number] | undefined => {
    let end = areaEnd(from);
    if (end > from) return ['area', end];
    if (source[from] === '[') return ['table', closed(from)];
    end = match(NAME, from);
    if (end === from) return undefined;
    if (source[end] === '(') return ['function', end];
    if (source[end] === '[') return ['table', closed(end)];
    return [/^(?:true|false)$/i.test(source.slice(from, end)) ? 'logical' : 'name', end];
  };

  const next = (at: number): readonly [TokenType, number] => {
    const first = source[at]!;
    let end = match(SPACE, at);
    if (end > at) return ['space', end];
    end = match(BRACKET, at);
    if (end > at) return [first as TokenType, end];
    if (first === '"') return (end = match(TEXT, at)) > at ? ['text', end] : ['unknown', source.length];
    if (first === '#' && (end = match(ERROR, at)) > at)
      return ['error', source.slice(at, end).toUpperCase() === '#REF!' ? lostEnd(end) : end];
    const prefix = mayHavePrefix ? scanPrefix(source, at) : undefined;
    if (prefix) {
      const after = prefix.end;
      if ((end = match(ERROR, after)) > after) return ['error', end];
      if ((end = match(QUOTED_NAME, after)) > after) return ['name', end];
      return operand(after) ?? ['unknown', after];
    }
    const found = operand(at);
    if (found) return found;
    if ((end = match(NUMBER, at)) > at) return ['number', end];
    if ((end = match(OPERATOR, at)) > at) return ['operator', end];
    return ['unknown', at + (source.codePointAt(at)! > 0xffff ? 2 : 1)];
  };

  for (let at = 0; at < source.length; ) {
    const [type, end] = next(at);
    tokens.push({ type, text: source.slice(at, end), at });
    at = end;
  }
  return tokens;
}

// Behind the bracket that closes the one at an index. In a column's name, ' takes the meaning from the next character.
export function bracketsEnd(source: string, from: number): number | undefined {
  for (let at = from, depth = 0; at < source.length; at++) {
    const code = source[at];
    if (code === "'") at++;
    else if (code === '[') depth++;
    else if (code === ']' && --depth === 0) return at + 1;
  }
  return undefined;
}

// The formula with some of its tokens written differently.
export function rewrite(
  source: string,
  change: (token: Token, index: number, tokens: readonly Token[]) => string,
  options?: TokenizeOptions,
): string {
  return tokenize(source, options).map(change).join('');
}
