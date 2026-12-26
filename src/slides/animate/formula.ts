// The formulas in animations: '#ppt_x+#ppt_w/2', 'sin(2*pi*$)*0.1'. Names stand for what the shape is like: with a #
// as it lies on the slide, without as it is at the moment. $ is the value that the keyframes give, and `rand` is asked for
// each number that is left to chance, 0 to 1.
import { entryOf } from '../../core/entries.ts';

export type Names = (name: string) => number;
export type Formula = (names: Names) => number;

const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI, e: Math.E };
const FUNCTIONS: Readonly<Record<string, (...values: number[]) => number>> = {
  abs: Math.abs, acos: Math.acos, asin: Math.asin, atan: Math.atan, ceil: Math.ceil, cos: Math.cos, cosh: Math.cosh, deg: (x) => (x * 180) / Math.PI, exp: Math.exp,
  floor: Math.floor, ln: Math.log, max: Math.max, min: Math.min, rad: (x) => (x * Math.PI) / 180, sin: Math.sin, sinh: Math.sinh, sqrt: Math.sqrt,
  tan: Math.tan, tanh: Math.tanh,
};
const OPERATORS: Readonly<Record<string, readonly [strength: number, apply: (a: number, b: number) => number]>> = {
  '+': [1, (a, b) => a + b], '-': [1, (a, b) => a - b], '*': [2, (a, b) => a * b], '/': [2, (a, b) => (b ? a / b : 0)], '%': [2, (a, b) => (b ? a % b : 0)], '^': [3, (a, b) => a ** b],
};
const TOKENS = /\s*(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|#?[a-z_][\w.]*|[-+*/%^(),$])/iy;
const DEPTH = 100, LENGTH = 1000;           // more than anybody writes, and less than what overflows the stack

const parsed = new Map<string, Formula | undefined>();

// Undefined for what is no formula: a word, a color.
export function parseFormula(text: string): Formula | undefined {
  if (!parsed.has(text)) {
    if (parsed.size > 1000) parsed.clear();
    parsed.set(text, parse(text));
  }
  return parsed.get(text);
}

function parse(text: string): Formula | undefined {
  const tokens: string[] = [];
  TOKENS.lastIndex = 0;
  for (let at = 0, end = text.trimEnd().length; at < end; at = TOKENS.lastIndex) {
    const match = TOKENS.exec(text);
    if (!match || tokens.length >= LENGTH) return undefined;
    tokens.push(match[1]!);
  }
  let next = 0, depth = 0;

  function term(): Formula | undefined {
    const token = tokens[next++];
    if (token === undefined || depth > DEPTH) return undefined;
    if (token === '-' || token === '+') {
      const value = expression(2);         // -2^2 is -4
      return value && (token === '-' ? (names) => -value(names) : value);
    }
    if (token === '(') {
      const inner = expression(0);
      return tokens[next++] === ')' ? inner : undefined;
    }
    if (/^[\d.]/.test(token)) { const value = Number(token); return () => value; }
    if (token === '$') return (names) => names('$');
    const name = token.toLowerCase(), call = entryOf(FUNCTIONS, name);
    if (name === 'rand' && tokens[next] === '(') return term() && ((names) => names(name)); // whatever is in the parentheses
    if (call && tokens[next] === '(') {
      const values: Formula[] = [];
      do {
        next++;
        const value = expression(0);
        if (!value) return undefined;
        values.push(value);
      } while (tokens[next] === ',');
      return tokens[next++] === ')' ? (names) => call(...values.map((value) => value(names))) : undefined;
    }
    if (Object.hasOwn(CONSTANTS, name)) return () => entryOf(CONSTANTS, name)!;
    return /^#?[a-z_]/i.test(token) ? (names) => names(token) : undefined;
  }

  function expression(weakest: number): Formula | undefined {
    depth++;
    let left = term();
    for (let operator = entryOf(OPERATORS, tokens[next] ?? ''); left && operator && operator[0] > weakest; operator = entryOf(OPERATORS, tokens[next] ?? '')) {
      const [strength, apply] = operator, before: Formula = left;
      next++;
      const right = expression(strength);
      left = right && ((names) => apply(before(names), right(names)));
    }
    depth--;
    return left;
  }

  const result = expression(0);
  return next === tokens.length ? result : undefined;
}
