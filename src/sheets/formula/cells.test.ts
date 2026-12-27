import { expect, test } from 'vitest';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { Blocks } from './cells.ts';
import { Lines } from './lines.ts';

test('values far apart can be read in either order across page and block boundaries', () => {
  const cells = new Blocks<number>(), last = MAX_ROWS - 1;
  for (const row of [0, 63, 64, 8191, 8192, 8193, 771_222, last]) {
    cells.set(row, 0, row);
    cells.set(row, 3, -row - 1);
  }
  cells.set(8192, 3, undefined);
  expect([...cells]).toEqual([0, -1, 63, -64, 64, -65, 8191, -8192, 8192, 8193, -8194, 771_222, -771_223, last, -MAX_ROWS]);
  const found: number[] = [];
  cells.each(8191, 0, 771_222, 3, (value) => void found.push(value));
  expect(found).toEqual([8191, 8192, 8193, 771_222, -8192, -8194, -771_223]);
  cells.each(64, 1, last, 3, (value) => (found.push(value), true));
  expect(found.at(-1)).toBe(-65);
  expect(found).toHaveLength(8);
});

test('moving a sparse row through a page boundary preserves the other blocks', () => {
  const cells = new Blocks<number>(), row = 771_222;
  cells.set(0, 0, -1);
  for (let column = 0; column < MAX_COLUMNS; column += 32) cells.set(row, column, column);
  cells.move(new Lines(0, { insert: 'rows', at: 1, count: 8192 }));
  cells.move(new Lines(0, { delete: 'rows', at: 8190, count: 8193 }));
  expect(cells.get(row, 0)).toBeUndefined();
  expect(cells.get(0, 0)).toBe(-1);
  expect(cells.get(row - 1, MAX_COLUMNS - 32)).toBe(MAX_COLUMNS - 32);
  expect([...cells]).toEqual([-1, ...Array.from({ length: MAX_COLUMNS / 32 }, (_, i) => i * 32)]);
});
