import { expect, test } from 'vitest';
import { cellName, parseRange } from '../../refs.ts';
import { Bench } from '../testing.ts';
import { findProblems, type CheckOptions } from './check.ts';
import { insertDataTable } from './table.ts';

test('mistakes, circles, and what is empty if that is wanted', async () => {
  const { calculation } = await Bench.of({ One: { A1: '12', B1: '=1/0', C1: '=C2', C2: '=C1' }, Two: { A1: '=B9*2' } });
  const found = (options?: CheckOptions) => [...findProblems(calculation, options)].map(({ sheet, row, column, problem }) => `${sheet}!${cellName(row, column)} ${problem}`);
  expect(found()).toEqual(['0!A1 numberStoredAsText', '0!B1 evalError', '0!C1 circular', '0!C2 circular']);
  expect(found({ sheet: 1, kinds: ['emptyCellReference'] })).toEqual(['1!A1 emptyCellReference']);
  expect(found({ kinds: ['evalError'] })).toEqual(['0!B1 evalError']);
});

test('data tables: by a column, by a row, by both', async () => {
  const bench = await Bench.of({ One: { A1: 2, A2: 3, B4: '=A1*A2', C4: '=A1+A2', A5: 10, A6: 20, B6: 'old', E4: '=A1*A2', F4: 5, G4: 6, E5: 7, E6: 8 } });
  await bench.apply(...insertDataTable(bench.workbook, 0, parseRange('A4:C6')!, { column: { row: 0, column: 0 } }));
  expect(bench.range('B5', 'C6')).toEqual([[30, 13], [60, 23]]);
  await bench.apply(...insertDataTable(bench.workbook, 0, parseRange('E4:G6')!, { row: { row: 0, column: 0 }, column: { row: 1, column: 0 } }));
  expect(bench.range('F5', 'G6')).toEqual([[35, 42], [40, 48]]);
  expect(await bench.set({ A2: 4 })).toContain('B5');
  expect(bench.at('B5')).toBe(40);
  expect(() => insertDataTable(bench.workbook, 0, parseRange('A1:C6')!, { column: { row: 0, column: 0 } })).toThrow('in the table itself');
  expect(() => insertDataTable(bench.workbook, 0, parseRange('A4:A6')!, { column: { row: 0, column: 0 } })).toThrow('room');
  expect(() => insertDataTable(bench.workbook, 0, parseRange('A4:B6')!, { column: { row: 0, column: 0 } })).toThrow('a part of');
});

test('a data table over a formula that spills leaves nothing of it', async () => {
  const spills = { formula: 'A5:A7*2', array: 'C5:C7', dynamic: true, value: 2 };
  const bench = await Bench.of({ One: { A1: 2, C4: '=A1*3', B4: '=A1', A5: 1, A6: 2, A7: 3, C5: spills, C6: { value: 4 }, C7: { value: 6 } } });
  await bench.apply(...insertDataTable(bench.workbook, 0, parseRange('A4:C6')!, { column: { row: 0, column: 0 } }));
  expect(bench.range('B5', 'C7')).toEqual([[1, 3], [2, 6], [undefined, undefined]]);
  expect(bench.workbook.sheets[0]!.grid.cell(6, 2)).toBeUndefined();
});
