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

test('looks one after the other are each of their own length', () => {
  expect(endOf(['x', 1], ['red', 60], ['blue', 60])).toBe(120);
});
