// The conditions of COUNTIF, SUMIFS, DSUM and their like: 5, "apple*", ">=10", "<>".
import { entryOf } from '../../../core/entries.ts';
import { compare, round15, sameText } from '../coerce.ts';
import { readNumber } from '../input.ts';
import { isError, type Value } from '../values.ts';

export interface Criterion {
  test(value: Value): boolean;
  readonly key?: string;                   // set if it asks for one value: see `keyOf`
}

// Values that count as the same have the same key. Text that reads as a number counts as that number.
export function keyOf(value: Value, date1904 = false): string | undefined {
  if (typeof value === 'number') return `n${round15(value)}`;
  if (typeof value === 'string') {
    const number = /\d/.test(value) ? readNumber(value, date1904) : undefined;
    return number ? `n${round15(number.value)}` : `t${value.toLowerCase()}`;
  }
  return typeof value === 'boolean' ? `b${value}` : undefined;
}

const OPERATORS: Readonly<Record<string, (order: number) => boolean>> = {
  '<': (order) => order < 0, '<=': (order) => order <= 0, '>': (order) => order > 0, '>=': (order) => order >= 0,
};

// `inTable`: in a table of criteria, as DSUM has them, text without an operator is only the beginning of what is looked for,
// and "=TRUE" is that text.
export function criterion(wanted: Value, date1904 = false, inTable = false): Criterion {
  if (wanted === null) return equalTo(0, date1904);
  if (typeof wanted !== 'string') return equalTo(wanted, date1904);
  const [, operator = '', operand = ''] = wanted.match(/^(<=|>=|<>|=|<|>)?(.*)$/s)!;
  if (operand === '') {
    if (operator === '=') return { test: (value) => value === null };
    if (operator === '<>') return { test: (value) => value !== null };
    if (operator === '') return { test: inTable ? (value) => typeof value === 'string' : (value) => value === null || value === '' };
  }
  const order = entryOf(OPERATORS, operator);
  if (order && operand === '') return { test: () => false };
  const target = inTable && /^(?:true|false)$/i.test(operand) ? operand : constantOf(operand, date1904);
  if (order) return { test: (value) => typeof value === typeof target && !isError(value) && value !== null && order(compare(value, target)) };
  // "=5" finds the text "5" too, but "<>5" does not leave it out.
  if (operator === '<>' && typeof target === 'number') return { test: (value) => typeof value !== 'number' || compare(value, target) !== 0 };
  const equal = typeof target === 'string' ? textEqualTo(target, inTable && operator === '') : equalTo(target, date1904);
  return operator === '<>' ? { test: (value) => !equal.test(value) } : equal;
}

function constantOf(text: string, date1904: boolean): Value {
  if (/^(?:true|false)$/i.test(text)) return text.toUpperCase() === 'TRUE';
  if (/^#[A-Z/0-9]+[!?]?$/i.test(text)) return { error: text.toUpperCase() as never };
  return readNumber(text, date1904)?.value ?? text;
}

function equalTo(target: Value, date1904: boolean): Criterion {
  if (isError(target)) return { test: (value) => isError(value) && value.error === target.error };
  const key = keyOf(target, date1904)!;
  if (typeof target === 'number') {
    return { key, test: (value) => (typeof value === 'number' ? value === target || compare(value, target) === 0 : typeof value === 'string' && keyOf(value, date1904) === key) };
  }
  return { key, test: (value) => value === target };
}

function textEqualTo(target: string, begins: boolean): Criterion {
  // SUMIF and DSUM take tildes literally unless the criterion also contains * or ?.
  if (!/[*?]/.test(target)) {
    if (begins) return { test: (value) => typeof value === 'string' && sameText(value.slice(0, target.length), target) };
    return { key: `t${target.toLowerCase()}`, test: (value) => typeof value === 'string' && sameText(value, target) };
  }
  const pattern = wildcards(target, begins ? 'prefix' : true);
  return { test: (value) => typeof value === 'string' && pattern.test(value) };
}

// ? is any character, * any number of them, and ~ takes that meaning from the character behind it, or means nothing.
// Match a prefix separately. Appending * to the text would let a trailing ~ escape it.
export function wildcards(text: string, whole: boolean | 'prefix' = true): RegExp {
  const [first = '', ...others] = (text.match(/~.?|[^~]/gsu) ?? []).reduce<string[]>((parts, char) => {
    if (char === '*') return [...parts, ''];
    const plain = char[0] === '~' ? char.slice(1) : char;
    return [...parts.slice(0, -1), parts.at(-1)! + (char === '?' ? '.' : plain.replace(/[\\^$.|+()[\]{}/*?]/, '\\$&'))];
  }, ['']);
  const last = others.pop();
  // What stands between two * may well be the first there is. Saying so keeps "*a*b*c*" from trying every combination.
  const between = others.map((part, i) => `(?=(.*?${part}))\\${i + 1}`).join('');
  const source = first + between + (last === undefined ? '' : `.*${last}`);
  return new RegExp(whole === 'prefix' ? `^${source}` : whole ? `^${source}$` : source, 'isu');
}
