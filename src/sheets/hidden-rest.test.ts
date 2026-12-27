import { expect, test } from 'vitest';
import { MAX_ROWS } from './grid.ts';
import { withHiddenRest } from './hidden-rest.ts';
import { sheet, workbook } from './edit/testing.ts';
import { geometryOf } from './layout/geometry.ts';
import { measureRows } from './layout/heights.ts';
import { environment, workbookOf } from './layout/testing.ts';
import type { Workbook } from './model.ts';
import { xls } from './xls/index.ts';
import { xlsb } from './xlsb/index.ts';
import { xlsx } from './xlsx/index.ts';

const form = sheet('S', { A2: 'x' });
const hidden = { ...form, grid: form.grid.edited({ rows: { height: 20 }, at: 1, count: 1 }).edited({ rows: { height: 15, hidden: true }, at: 4, count: MAX_ROWS - 4 }) };

test('rows that are hidden to the end are one setting, and those above show', () => {
  const { grid, defaults } = withHiddenRest(hidden);
  expect(defaults).toEqual({ zeroHeight: true });
  expect(grid.rowInfos).toEqual([{ at: 0, count: 1, info: { hidden: false } }, { at: 1, count: 1, info: { height: 20 } }, { at: 2, count: 2, info: { hidden: false } }]);
  expect(grid.cell(1, 0)).toEqual({ value: 'x' });
});

test('those with cells among them stay as they are', () => {
  const { grid } = withHiddenRest({ ...hidden, grid: hidden.grid.edited({ cells: [[6, 0, { value: 1 }], [6, 1, { value: 2 }], [7, 0, { value: 3 }]] }) });
  expect(grid.rowInfos.at(-1)).toEqual({ at: 6, count: 2, info: { height: 15, hidden: true } });
});

test('hiding only the last row needs no extra rows', async () => {
  const other = { ...form, grid: form.grid.edited({ rows: { hidden: true }, at: MAX_ROWS - 1, count: 1 }) };
  expect(withHiddenRest(other)).toBe(other);
  const bytes = await xlsx.write!(workbook([other])), { sheets: [again] } = await xlsx.read!(bytes);
  expect(again!.grid.rowInfos).toEqual(other.grid.rowInfos);
});

test('a value on the last hidden row does not bring back the empty rows before it', async () => {
  for (const [format, last] of [[xlsx, MAX_ROWS - 1], [xlsb, MAX_ROWS - 1], [xls, 65535]] as const) {
    const other = { ...hidden, grid: hidden.grid.edited({ cells: [[last, 0, { value: 1 }]] }) };
    const bytes = await format.write!(workbook([other])), { sheets: [again] } = await format.read!(bytes);
    expect(bytes.length).toBeLessThan(20_000);
    expect(again!.defaults?.zeroHeight).toBe(true);
    expect(again!.grid.row(4)).toBeUndefined();
    expect(again!.grid.row(last)?.hidden).toBe(true);
    expect(again!.grid.cell(last, 0)?.value).toBe(1);
  }
});

test('naming the visible rows keeps the height of the gaps and lets those with text follow a tall column', async () => {
  const heights = (book: Workbook) => {
    const geometry = geometryOf(book, book.sheets[0]!, environment.fonts);
    measureRows(book, 0, geometry, 0, 5, environment);
    return Array.from({ length: 6 }, (_, row) => geometry.rows.size(row));
  };
  for (const defaults of [{ rowHeight: 12.75 }, { rowHeight: 20, custom: true }]) {
    const columns = { C: { format: { font: { size: 20 } } } }, rows = { 3: { height: 25, custom: true }, 4: {} };
    const book = workbookOf({ cells: { A2: 'x' }, defaults, columns, rows }), first = book.sheets[0]!;
    const grid = first.grid.edited({ rows: { hidden: true }, at: 5, count: MAX_ROWS - 5 });
    const before = { ...book, sheets: [{ ...first, grid }] }, expected = heights(before);
    expect(expected).toEqual([defaults.rowHeight, 21.75, 25, 21.75, defaults.rowHeight, 0]);
    for (const format of [xlsx, xlsb, xls]) expect(heights(await format.read!(await format.write!(before)))).toEqual(expected);
  }
});

test('hiding rows beyond the XLS limit leaves its visible rows alone', async () => {
  const other = { ...form, grid: form.grid.edited({ rows: { hidden: true }, at: 65536, count: MAX_ROWS - 65536 }) };
  const bytes = await xls.write!(workbook([other])), { sheets: [again] } = await xls.read!(bytes);
  expect(bytes.length).toBeLessThan(20_000);
  expect(again!.defaults?.zeroHeight).toBeFalsy();
  expect(again!.grid.row(65535)).toBeUndefined();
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
