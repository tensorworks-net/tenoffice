import { expect, test } from 'vitest';
import type { Bullet } from '../text/properties.ts';
import { NumbersRead, NumbersWritten } from './numbering.ts';

const NUMBER: Bullet = { type: 'number', scheme: 'arabicPeriod' }, NONE: Bullet = { type: 'none' };
const starting = (start: number): Bullet => ({ ...NUMBER, start });

test('numbers go on after a paragraph without one in the list, for which those after it need a start', () => {
  const numbers = new NumbersRead();
  expect([NUMBER, NONE, NUMBER, NUMBER].map((bullet) => numbers.next(0, bullet))).toEqual([NUMBER, NONE, starting(2), starting(2)]);
});

test('numbers begin anew after a paragraph outside of lists, and below a level that comes first', () => {
  const numbers = new NumbersRead();
  expect([[0, NUMBER], [1, NUMBER], [0, NUMBER], [1, NUMBER], [0, undefined], [0, NUMBER]].map(([level, bullet]) => numbers.next(level as number, bullet as Bullet))).toEqual([NUMBER, NUMBER, NUMBER, NUMBER, undefined, NUMBER]);
});

test('an item that starts anew passes its start on', () => {
  const numbers = new NumbersRead();
  expect([numbers.next(0, NUMBER), numbers.next(0, NUMBER, 5), numbers.next(0, NUMBER)]).toEqual([NUMBER, starting(5), starting(5)]);
});

test('what was read is one list again when it is written', () => {
  const numbers = new NumbersWritten();
  expect([NUMBER, NONE, starting(2), starting(2), starting(7)].map((bullet) => numbers.next(0, bullet))).toEqual([false, false, true, true, false]);
});
