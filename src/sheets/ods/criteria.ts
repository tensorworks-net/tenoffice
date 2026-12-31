// Calc can count arrays and use regular expressions as criteria. Translate the
// cases with a direct spreadsheet equivalent. Never execute a pattern from a file.
import type { CallNode } from '../formula/ast.ts';
import { constantText, print } from '../formula/print.ts';
import { rangeName, rangeOf } from '../refs.ts';

const COUNT = /\bCOUNTIFS?\s*\(/i;
export const countInput = (formula: string, all = false): boolean =>
  COUNT.test(formula) && (all || formula.includes('".') || formula.includes('"^.') || formula.includes('(?') || /\(\s*(?:IF\s*\(|\{)/i.test(formula));

// The (?i) and (?-i) switches affect everything up to the next switch.
// Restrict the translation to plain words. MID and EXACT can then check each
// case-sensitive run at its literal position, and equality checks the whole word.
function wordTests(pattern: string, cells: string): string | undefined {
  if (!pattern.includes('(?') || !/^(?:[A-Za-z ]|\(\?-?i\))+$/.test(pattern)) return undefined;
  const tests: string[] = [];
  let word = '', exact = false;
  for (const [part] of pattern.matchAll(/[A-Za-z ]+|\(\?-?i\)/g)) {
    if (part[0] === '(') {
      exact = part === '(?-i)';
      continue;
    }
    if (exact) {
      if (tests.length === 8) return undefined;
      tests.push(`EXACT(MID(${cells},${word.length + 1},${part.length}),${constantText(part)})`);
    }
    word += part;
  }
  if (!word || word.length > 255) return undefined;
  const literal = constantText(word);
  if (!tests.length) return `COUNTIF(${cells},${literal})`;
  const test = pattern === '(?-i)' + word ? `EXACT(${cells},${literal})` : `(LOWER(${cells})=${constantText(word.toLowerCase())})*${tests.join('*')}`;
  // A failed comparison or error is not a number when used as the divisor.
  // IFERROR would intersect the range before comparing in a legacy Excel cell.
  return `SUMPRODUCT(--ISNUMBER(1/(${test})))`;
}

// With partial-cell criteria enabled, a text "5" searches strings for the digit
// and numbers for exactly 5. The number 5 only searches numbers. For other
// operators Calc keeps whole numeric comparisons.
function partialCount(key: string | number, cells: string, regex: boolean): string | undefined {
  const number = (value: number) => `SUMPRODUCT(--ISNUMBER(${cells}),--ISNUMBER(1/(${cells}=${constantText(value)})))`;
  if (typeof key === 'number') return number(key);
  const match = /^(=|<>)?(\(\?-?i\))?([A-Za-z0-9 ]+)$/.exec(key);
  if (!match || (match[2] && !regex)) return undefined;
  const text = match[3]!, find = match[2] === '(?-i)' ? 'FIND' : 'SEARCH';
  if (text.length > 255) return undefined;
  const strings = `SUMPRODUCT(--ISTEXT(${cells}),--ISNUMBER(${find}(${constantText(text)},${cells})))`;
  const target = /^\d+$/.test(text) && Number.isSafeInteger(+text) ? `${strings}+${number(+text)}` : strings;
  return match[1] === '<>' ? `(ROWS(${cells})*COLUMNS(${cells})-(${target}))` : `(${target})`;
}

export interface SearchSettings {
  readonly regex: boolean;
  readonly wildcards: boolean;
  readonly partial: boolean;
  readonly sensitive: boolean;
  readonly emptyArrays: ReadonlySet<string>;
}

// A Calc comparison in the condition of IF uses numeric Booleans and the
// document's case setting. COUNTIF itself normally ignores case.
function matrixIf(array: CallNode, sensitive: boolean): string {
  const test = array.args[0];
  if (test?.type !== 'binary' || (test.operator !== '=' && test.operator !== '<>')) return print(array);
  const [cells, value] = test.left.type === 'area' ? [test.left, test.right] : [test.right, test.left];
  if (cells.type !== 'area') return print(array);
  const source = print(cells);
  let equal: string | undefined;
  if (sensitive && value.type === 'text' && value.value) equal = `EXACT(${source},${print(value)})`;
  if (value.type === 'number' && (value.value === 0 || value.value === 1))
    equal = `((${source}=${value.value})+(${source}=${value.value ? 'TRUE()' : 'FALSE()'}))>0`;
  if (equal === undefined) return print(array);
  const comparison = test.operator === '=' ? equal : `NOT(${equal})`;
  return print(array, (node) => node === test ? comparison : undefined);
}

export function calcCount(call: CallNode, sheet: string, matrix: boolean, { regex, partial, sensitive, emptyArrays }: SearchSettings): string | undefined {
  if (call.args.length !== 2 || !/^COUNTIFS?$/i.test(call.name ?? '')) return undefined;
  const [array, key] = call.args;
  if (array?.type === 'area' && !array.sheet?.book && !array.sheet?.last) {
    if (partial && (key?.type === 'text' || key?.type === 'number')) {
      const count = partialCount(key.value, print(array), regex);
      if (count !== undefined) return count;
    }
    if (key?.type !== 'text') return undefined;
    const name = array.sheet?.sheet ?? sheet;
    if (key.value === '' && emptyArrays.has(name + '!' + rangeName(rangeOf(array)))) {
      const { to: _, ...first } = array;
      return `IF(ISFORMULA(${print(first)}),COUNTIF(${print(array)},0),${print(call)})`;
    }
    if (!regex) return undefined;
    // Both patterns include numbers, Booleans and errors. Only .* also includes
    // a formula returning empty text. Neither counts a truly empty cell.
    const cells = print(array);
    if (/^\^?\.\*\$?$/.test(key.value)) return `COUNTA(${cells})`;
    if (/^\^?\.\+\$?$/.test(key.value)) return `(ROWS(${cells})*COLUMNS(${cells})-COUNTBLANK(${cells}))`;
    return partial ? undefined : wordTests(key.value, cells);
  }
  // An IF returning an array is accepted in a matrix formula (AOO#65866).
  // A numeric criterion matches a Boolean as its number, but not numeric text.
  if (key?.type !== 'number' || !matrix || array?.type !== 'call' || array.name?.toUpperCase() !== 'IF') return undefined;
  // An error element counts in Calc COUNTIF, while COUNTIFS omits it.
  const error = call.name?.toUpperCase() === 'COUNTIF' ? 'TRUE()' : 'FALSE()';
  const source = matrixIf(array, sensitive);
  if (key.value === 0 || key.value === 1) {
    const logical = key.value === 1 ? 'TRUE()' : 'FALSE()';
    return `LET(_values,${source},SUMPRODUCT(--IFERROR(((_values=${key.value})+(_values=${logical}))>0,${error})))`;
  }
  return `SUMPRODUCT(--IFERROR(${source}=${print(key)},${error}))`;
}
