import { expect, test } from 'vitest';
import { dice } from '../../../test/dice.ts';
import { isKey, keysBetween, newKeys, rising } from './order.ts';

test('words between two others, before the first and after the last', () => {
  expect(keysBetween(undefined, undefined, 3)).toEqual(['a0', 'a1', 'a2']);
  expect(keysBetween('a0', 'a1', 1)).toEqual(['a0V']);
  expect(keysBetween('az', undefined, 1)).toEqual(['b00']);
  expect(keysBetween(undefined, 'a0', 2)).toEqual(['Zy', 'Zz']);
  const roll = dice(1), keys = ['a0', 'a1'];
  for (let i = 0; i < 2000; i++) { const at = roll(keys.length + 1); keys.splice(at, 0, ...keysBetween(keys[at - 1], keys[at], 1 + roll(3))); }
  expect(keys.every((key, i) => isKey(key) && (i === 0 || keys[i - 1]! < key))).toBe(true);
  expect(Math.max(...keys.map((key) => key.length))).toBeLessThan(12);
});

test('what stands as it stood keeps its word', () => {
  expect([...rising([3, 0, 1, -1, 2])].toSorted()).toEqual([1, 2, 4]);
  expect(newKeys([{ at: 1, index: 'a1' }, { index: null }, { at: 2, index: 'a2' }, { at: 0, index: 'a0' }])).toEqual(['a1', 'a1V', 'a2', 'a3']);
  expect(newKeys([{ at: 0, index: undefined }, { index: null }])).toEqual([undefined, null]); // the file has none
  expect(newKeys([{ index: null }, { index: null }])).toEqual(['a0', 'a1']);
  expect(newKeys([{ at: 0, index: 'a5' }, { at: 1, index: 'a5' }, { index: null }])).toEqual(['a5', 'a5', 'a6']); // wrong before, and not worse now
});
