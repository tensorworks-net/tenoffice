import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { workbookOf } from '../layout/testing.ts';
import { rangeName } from '../refs.ts';
import { select } from './selection.ts';
import { addSums, sumFor } from './sums.ts';

test('a sum is of the numbers above, or else of those before it', () => {
  const book = workbookOf({ cells: { A1: 'Year', A2: 1, A3: 2, B2: 3, B3: 4, D2: 5, E4: 'x' } });
  const of = (at: string): string | undefined => { const range = sumFor(book, select(0, at)); return range && rangeName(range); };
  expect(['A4', 'A6', 'C2', 'C3', 'E2', 'E5', 'G9'].map(of)).toEqual(['A2:A3', 'A2:A5', 'A2:B2', 'A3:B3', 'D2', undefined, undefined]);
});

test('sums are put below, beside, or in the blank cells that are selected along', () => {
  const book = workbookOf({ cells: { A1: 1, A2: 2, B1: 3, B2: 4, A4: 9 } });
  const after = (at: string, options = {}): Record<string, string> => {
    const { grid } = applyAll(book, addSums(book, select(0, at), options).ops).sheets[0]!;
    return Object.fromEntries([...grid.cells()].flatMap(([row, column, { formula }]) => (formula === undefined ? [] : [[`${'ABCD'[column]}${row + 1}`, formula]])));
  };
  expect(after('A1:B2')).toEqual({ A3: 'SUM(A1:A2)', B3: 'SUM(B1:B2)' });
  expect(after('A1:B1')).toEqual({ C1: 'SUM(A1:B1)' });
  expect(after('A1:C2')).toEqual({ C1: 'SUM(A1:B1)', C2: 'SUM(A2:B2)' });
  expect(after('B1:B2', { function: 'MAX' })).toEqual({ B3: 'MAX(B1:B2)' });
  expect(after('A3:A4')).toEqual({ A5: 'SUM(A3:A4)' });
  expect(after('C5:D6')).toEqual({});
});
