import { expect, test } from 'vitest';
import { MAX_ROWS } from './grid.ts';
import { withHiddenRest } from './hidden-rest.ts';
import { sheet, workbook } from './edit/testing.ts';
import { xlsx } from './xlsx/index.ts';

const form = sheet('S', { A2: 'x' });
const hidden = { ...form, grid: form.grid.edited({ rows: { height: 20 }, at: 1, count: 1 }).edited({ rows: { height: 15, hidden: true }, at: 4, count: MAX_ROWS - 4 }) };

test('rows that are hidden to the end are one setting, and those above show', () => {
  const { grid, defaults } = withHiddenRest(hidden);
  expect(defaults).toEqual({ zeroHeight: true });
  expect(grid.rowInfos).toEqual([{ at: 0, count: 1, info: {} }, { at: 1, count: 1, info: { height: 20 } }, { at: 2, count: 2, info: {} }]);
  expect(grid.cell(1, 0)).toEqual({ value: 'x' });
});

test('those with cells among them stay as they are', () => {
  const { grid } = withHiddenRest({ ...hidden, grid: hidden.grid.edited({ cells: [[6, 0, { value: 1 }]] }) });
  expect(grid.rowInfos.at(-1)).toEqual({ at: 4, count: 3, info: { height: 15, hidden: true } });
});

test('a rest that shows, has a look or is in the outline is left alone', () => {
  for (const rows of [{ hidden: null }, { level: 1 }, { format: { font: { bold: true } } }]) {
    const other = { ...hidden, grid: hidden.grid.edited({ rows, at: 4, count: MAX_ROWS - 4 }) };
    expect(withHiddenRest(other)).toBe(other);
  }
});

test('a workbook with it is small, and the same after it was saved', async () => {
  const bytes = await xlsx.write!(workbook([hidden])), { sheets: [again] } = await xlsx.read!(bytes);
  expect(bytes.length).toBeLessThan(20_000);
  expect(again!.defaults?.zeroHeight).toBe(true);
  expect(again!.grid.rowInfos).toEqual(withHiddenRest(hidden).grid.rowInfos);
});
