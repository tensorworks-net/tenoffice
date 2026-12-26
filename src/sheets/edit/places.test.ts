// Exchanging what is in the cells of a sheet, against a plain table of what is where.
import { expect, test } from 'vitest';
import type { CarryOp } from '../../core/edit/change.ts';
import type { Applied } from '../../core/edit/history.ts';
import { Carries, Places } from './places.ts';
import { random, type Dice } from './testing.ts';

const SIZE = 6;
const nameOf = ([row, column]: readonly [readonly [number, number], readonly [number, number]]): string => `${row[1]},${column[1]}`;
const cell = (row: number, column: number) => [[0, row], [0, column]] as const;

test('exchanged stretches are as if each cell had been exchanged for itself', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const dice = random(seed), places = new Places(), plain = new Map<string, string>();
    for (let row = 0; row < SIZE; row++) for (let column = 0; column < SIZE; column++) plain.set(`${row},${column}`, `${row},${column}`);
    for (let step = 0; step < 30; step++) {
      const [row, other, column, to] = [dice(SIZE), dice(SIZE), dice(SIZE), dice(SIZE)], apart = row === other ? Math.abs(column - to) : SIZE;
      const length = Math.min(1 + dice(3), SIZE - column, SIZE - to, apart);
      if (!length) continue;
      places.swap(cell(row, column), cell(other, to), length);
      for (let i = 0; i < length; i++) {
        const [a, b] = [`${row},${column + i}`, `${other},${to + i}`], [first, second] = [plain.get(a)!, plain.get(b)!];
        plain.set(a, second).set(b, first);
      }
      for (const [place, home] of plain) {
        const at = cell(...place.split(',').map(Number) as [number, number]), from = cell(...home.split(',').map(Number) as [number, number]);
        expect([nameOf(places.homeOf(at)), nameOf(places.placeOf(from))], `seed ${seed}, step ${step}`).toEqual([home, place]);
      }
    }
  }
});

const sorted = (dice: Dice): CarryOp => {
  const rows = [0, 1, 2, 3, 4, 5].slice(dice(3), 4 + dice(3)), left = dice(3), length = 1 + dice(4), to = rows.toSorted(() => dice(3) - 1);
  return { object: '', carry: rows.map((row, i) => [[0, row, 1], [0, left, length], [0, to[i]!, 1], [0, left, length]]) };
};
const cells = Array.from({ length: SIZE * SIZE }, (_, i) => cell(Math.floor(i / SIZE), i % SIZE));
const placesIn = (carries: Carries): string[] => cells.map((home) => nameOf(carries.now.placeOf(home)));

test('what is sorted at the same time comes to the same in whatever order it is heard of, and nothing is there twice', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const dice = random(seed), one = new Carries(), other = new Carries();
    let shown = new Map(cells.map((at) => [nameOf(at), nameOf(at)])); // in the document: what is where
    const take = (): void => {
      const since = other.take();
      if (since) shown = new Map(cells.map((at) => [nameOf(since.placeOf(at)), shown.get(nameOf(at))!]));
      expect(cells.map((home) => shown.get(nameOf(other.now.placeOf(home)))), `seed ${seed}`).toEqual(cells.map(nameOf));
    };
    const ops = Array.from({ length: 5 }, (_, i) => ({ by: { client: i + 1, seq: 1, time: dice(3), off: false } as unknown as Applied, op: sorted(dice) }));
    for (const { by, op } of ops) one.add(by, [by.client, 1], op);
    for (const { by, op } of ops.toSorted(() => dice(3) - 1)) {
      other.add(by, [by.client, 1], op);
      if (dice(2)) take();
    }
    expect(placesIn(one), `seed ${seed}`).toEqual(placesIn(other));
    expect(new Set(placesIn(one)).size).toBe(SIZE * SIZE);
    for (const { by, op } of ops.toSorted(() => dice(3) - 1)) {
      (by as { off: boolean }).off = true;
      other.settle(op);
      if (dice(2)) take();
    }
    take();
    expect(other.now.isEmpty, `seed ${seed}, all undone`).toBe(true);
  }
});
