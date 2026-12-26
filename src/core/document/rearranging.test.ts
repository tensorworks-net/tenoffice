import { expect, test } from 'vitest';
import { dice } from '../../../test/dice.ts';
import { applyAll, type Op } from './op.ts';
import { rearranging, type Stretch } from './rearranging.ts';

// What stretches of a list come to.
const after = (list: readonly number[], before: readonly Stretch[], now: readonly Stretch[]): readonly number[] =>
  applyAll({ list }, rearranging(before, now).map((move): Op => ({ path: ['list'], ...move }))).list;
const items = (all: readonly Stretch[]): number[] => all.flatMap(([at, count]) => Array.from({ length: count }, (_, i) => at + i));

test('what follows each other both times is moved together, and what is moved is the least', () => {
  expect(rearranging([[0, 10]], [[0, 10]])).toEqual([]);
  expect(rearranging([[0, 10]], [[4, 3], [0, 4], [7, 3]])).toEqual([{ move: 4, count: 3, to: 0 }]);
  expect(rearranging([[0, 1], [1, 1], [2, 1], [3, 1]], [[1, 1], [2, 1], [3, 1], [0, 1]])).toEqual([{ move: 0, count: 1, to: 3 }]);
});

test('any order becomes any other', () => {
  const roll = dice(7);
  for (let round = 0; round < 300; round++) {
    const cut = (): Stretch[] => {
      const all: Stretch[] = [];
      for (let at = 0; at < 20; ) {
        const count = Math.min(20 - at, roll(6));
        all.push([at, count]);
        at += count;
      }
      for (let i = all.length - 1; i > 0; i--) {
        const j = roll(i + 1);
        [all[i], all[j]] = [all[j]!, all[i]!];
      }
      return all;
    };
    const before = cut(), now = cut();
    expect(after(items(before), before, now)).toEqual(items(now));
  }
});
