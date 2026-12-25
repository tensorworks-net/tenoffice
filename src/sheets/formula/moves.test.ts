import { expect, test } from 'vitest';
import { random } from '../../core/edit/testing.ts';
import type { GridEdit } from '../grid.ts';
import { Moves } from './moves.ts';

const movesBy = (...edits: readonly GridEdit[]): Moves => {
  const moves = new Moves();
  for (const edit of edits) moves.add({ path: ['sheets', 0, 'grid'], edit });
  return moves;
};
const rows = (top: number, bottom: number, sheet = 0) => ({ sheet, top, left: 0, bottom, right: 3 });

test('a range stays together unless something comes into it or goes from it', () => {
  const inserted = movesBy({ insert: 'rows', stretches: [[2, 1], [5, 2]] });
  expect([rows(0, 1), rows(2, 4), rows(5, 9), rows(1, 2), rows(2, 4, 1)].map((area) => inserted.area(area))).toEqual([rows(0, 1), rows(3, 5), rows(8, 12), undefined, rows(2, 4, 1)]);
  const deleted = movesBy({ delete: 'rows', stretches: [[2, 1], [5, 2]] });
  expect([rows(0, 1), rows(3, 4), rows(7, 9), rows(1, 3), rows(6, 6)].map((area) => deleted.area(area))).toEqual([rows(0, 1), rows(2, 3), rows(4, 6), undefined, undefined]);
  expect(movesBy({ insert: 'columns', at: 0, count: 16_381 }).area(rows(1, 1))).toBeUndefined();
});

test('many places at once are as one after the other from the last on, and what is somewhere came from where it went from', () => {
  for (let seed = 1; seed < 40; seed++) {
    const dice = random(seed), what = dice(2) ? 'rows' : 'columns', isInsert = dice(2) === 1;
    const stretches: [number, number][] = [];
    for (let at = dice(3); stretches.length < 2 + dice(6); at += 1 + dice(4)) {
      const count = 1 + dice(3);
      stretches.push([at, count]);
      at += count;
    }
    const edit = (places: typeof stretches): GridEdit => (isInsert ? { insert: what, stretches: places } : { delete: what, stretches: places });
    const together = movesBy(edit(stretches)), single = movesBy(...stretches.toReversed().map((place) => edit([place])));
    for (let i = 0; i < 40; i++) {
      const cell = { sheet: 0, row: i, column: i }, moved = together.cell(cell), area = { sheet: 0, top: i, left: i, bottom: i + dice(4), right: i + dice(4) };
      expect(moved).toEqual(single.cell(cell));
      expect(together.area(area)).toEqual(single.area(area));
      expect(together.origin(cell)).toEqual(single.origin(cell));
      if (moved) expect(together.origin(moved)).toEqual(cell);
    }
  }
});
