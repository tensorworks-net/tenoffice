import { expect, test } from 'vitest';
import { dice } from '../../../../test/dice.ts';
import { align, pairAlike, withoutChance } from './align.ts';

const numbers = (text: string): number[] => [...text].map((letter) => letter.charCodeAt(0));
// What stays, with what goes in braces and what comes in parentheses.
function told(a: string, b: string, found = align(numbers(a), numbers(b))): string {
  let result = '', at = 0;
  for (let i = 0; i < a.length; ) {
    let gone = '';
    while (i < a.length && found[i] === -1) gone += a[i++];
    const next = i < a.length ? found[i]! : b.length, come = b.slice(at, next);
    result += (gone && `{${gone}}`) + (come && `(${come})`);
    while (i < a.length && found[i] === next + i - (found.indexOf(next))) result += a[i++];
    at = i ? (found[i - 1] === -1 ? next : found[i - 1]! + 1) : 0;
  }
  return result + (at < b.length && a.length === 0 ? `(${b})` : at < b.length && found.at(-1) !== -1 ? `(${b.slice(at)})` : '');
}

test('what goes and what comes', () => {
  expect(told('abcdef', 'abXdeYf')).toBe('ab{c}(X)de(Y)f');
  expect(told('abc', '')).toBe('{abc}');
  expect(told('', 'abc')).toBe('(abc)');
  expect(told('abc', 'xyz')).toBe('{abc}(xyz)');
});

test('as much stays as can be, however long they are', () => {
  const roll = dice(5);
  const longest = (a: readonly number[], b: readonly number[]): number => {
    let row = new Array<number>(b.length + 1).fill(0);
    for (const one of a) { const next = [0]; b.forEach((other, j) => next.push(one === other ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!))); row = next; }
    return row.at(-1)!;
  };
  for (let round = 0; round < 200; round++) {
    const a = Array.from({ length: roll(20) }, () => roll(5)), b = Array.from({ length: roll(20) }, () => roll(5)), found = align(a, b), same = [...found].flatMap((j, i) => (j < 0 ? [] : [[i, j] as const]));
    expect(same.length).toBe(longest(a, b));
    expect(same.every(([i, j], at) => a[i] === b[j] && (at === 0 || same[at - 1]![1] < j))).toBe(true);
  }
  const long = Array.from({ length: 200_000 }, (_, i) => (i % 3 ? i : 7)), changed = long.flatMap((one, i) => (i % 1000 === 5 ? [] : i % 1000 === 9 ? [one, -i] : [one]));
  expect(align(long, changed).filter((j) => j < 0)).toHaveLength(200);
});

test('what is the same by chance is taken back', () => {
  const weigh = () => 1, clean = (a: string, b: string): string => told(a, b, withoutChance(align(numbers(a), numbers(b)), b.length, weigh, weigh));
  expect(clean('ab1cd', 'xy1zw')).toBe('{ab1cd}(xy1zw)');
  expect(clean('a123b', 'x123y')).toBe('{a}(x)123{b}(y)');
  expect(clean('1ab', '1xy')).toBe('1{ab}(xy)');
});

test('those that are alike, in their order', () => {
  const a = [10, 50, 90], b = [48, 11, 91, 53], like = (i: number, j: number): number => Math.max(0, 1 - Math.abs(a[i]! - b[j]!) / 10);
  expect(pairAlike(3, 4, like)).toEqual([[0, 1], [2, 2]]);
  expect(pairAlike(0, 4, like)).toEqual([]);
});
