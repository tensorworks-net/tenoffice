import { expect, test } from 'vitest';
import { EmptyCells } from './empty-cells.ts';

// Stretches of rows from the top: 'x' has content, '' nothing at all, anything else is a look.
function endOf(...stretches: readonly (readonly [what: string, rows: number])[]): number | undefined {
  const cells = new EmptyCells();
  let row = 0;
  for (const [what, rows] of stretches) {
    for (const end = row + rows; row < end; row++) {
      if (what === 'x') cells.content(row, 0);
      else if (what) cells.empty(row, 0, what);
    }
  }
  return [...cells.ends()][0]?.[0];
}

test('a few filled cells are printed, a long stretch of them is not', () => {
  expect(endOf(['x', 1], ['red', 83])).toBe(83);
  expect(endOf(['x', 1], ['red', 84])).toBe(0);
  expect(endOf(['red', 32_000])).toBeUndefined();
});

test('nothing below a long stretch counts but content', () => {
  expect(endOf(['x', 1], ['red', 100], ['blue', 1])).toBe(0);
  expect(endOf(['x', 1], ['', 84], ['blue', 1])).toBe(0);
  expect(endOf(['x', 1], ['', 83], ['blue', 1])).toBe(84);
  expect(endOf(['red', 100], ['x', 1], ['blue', 2])).toBe(102);
});

test('cells that are not there look as their column does', () => {
  const lastOf = (column: string | undefined, plain?: string): number => {
    const cells = new EmptyCells(() => column);
    cells.content(0, 0);
    cells.empty(40, 0, 'red');
    cells.empty(60, 0, plain);
    return [...cells.ends()][0]![0];
  };
  expect(lastOf(undefined)).toBe(40);
  expect(lastOf('red')).toBe(59);            // all alike but for one, and then to the end of the sheet
  expect(lastOf('red', 'red')).toBe(0);
  expect(lastOf('blue')).toBe(59);
});

test('looks one after the other are each of their own length', () => {
  expect(endOf(['x', 1], ['red', 60], ['blue', 60])).toBe(120);
});

test('many columns alike beside the last with something in it are not printed either', () => {
  const lastOf = (...stretches: readonly (readonly [what: string, columns: number])[]): number => {
    const cells = new EmptyCells();
    for (let row = 0; row < 2; row++) {
      let column = 0;
      for (const [what, columns] of stretches) {
        for (const end = column + columns; column < end; column++) {
          if (what === 'x') cells.content(row, column);
          else if (what) cells.empty(row, column, `${what} ${row}`);
        }
      }
    }
    return Math.max(...[...cells.ends()].map(([, column]) => column));
  };
  expect(lastOf(['x', 2], ['red', 29])).toBe(30);
  expect(lastOf(['x', 2], ['red', 30])).toBe(1);
  expect(lastOf(['x', 2], ['red', 20], ['blue', 40], ['red', 1])).toBe(21);
  expect(lastOf(['x', 2], ['', 30], ['blue', 4])).toBe(1);
  expect(lastOf(['red', 40], ['x', 1])).toBe(40);
});
