import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import type { Workbook } from '../model.ts';
import { cellName } from '../refs.ts';
import { calculate } from './results.ts';

const valuesOf = ({ sheets: [sheet] }: Workbook): Record<string, unknown> => Object.fromEntries([...sheet!.grid.cells()].map(([row, column, { value }]) => [cellName(row, column), value]));

test('formulas get their results', async () => {
  const workbook = createWorkbook({ sheets: [{ name: 'a', rows: [[1, 2, { formula: 'A1+B1' }], [{ formula: 'C1&"!"' }]] }] });
  const done = await calculate(workbook);
  expect(valuesOf(done)).toEqual({ A1: 1, B1: 2, C1: 3, A2: '3!' });
  expect(done.sheets[0]!.grid.cell(0, 2)).toEqual({ formula: 'A1+B1', value: 3 });
  expect(await calculate(done)).toBe(done);
});

test('what spills is in the cells it fills, and leaves those it no longer does', async () => {
  const rows = (count: number) => [[{ formula: `SEQUENCE(${count})` }, 'beside']], first = await calculate(createWorkbook({ sheets: [{ name: 'a', rows: rows(3) }] }));
  expect(valuesOf(first)).toEqual({ A1: 1, B1: 'beside', A2: 2, A3: 3 });
  expect(first.sheets[0]!.grid.cell(0, 0)).toMatchObject({ array: 'A1:A3', dynamic: true });
  const shorter = first.sheets[0]!.grid.edited({ cells: [[0, 0, { ...first.sheets[0]!.grid.cell(0, 0), formula: 'SEQUENCE(2)' }]] });
  const again = await calculate({ ...first, sheets: [{ ...first.sheets[0]!, grid: shorter }] }, { all: true });
  expect(valuesOf(again)).toEqual({ A1: 1, B1: 'beside', A2: 2 });
});

test('charts show the results, but not those of hidden rows', async () => {
  const made = createWorkbook({ sheets: [{
    name: 'a', rows: [['', 'Cost'], ['Jan', 3], { cells: ['Feb', { formula: 'B2+1' }] }, { cells: ['Mar', 9], hidden: true }], charts: [{ kind: 'line', data: 'A1:B4', at: 'D1' }],
  }] });
  const { sheets: [sheet] } = await calculate(made), drawing = sheet!.drawings![0]!.drawing;
  expect(drawing.type === 'chart' && drawing.chart.series[0]!.values!.values).toEqual([3, 4]);
});
