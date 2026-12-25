import { expect, test } from 'vitest';
import { createWorkbook, sheetName } from './create.ts';

test('a new workbook has a sheet', () => {
  expect(createWorkbook().sheets.map(({ id, name }) => [id, name])).toEqual([['1', 'Sheet1']]);
});

test('a sheet’s name has no signs that Excel forbids, is not too long and not there yet', () => {
  expect(sheetName('a/b:c')).toBe('a b c');
  expect(sheetName('x'.repeat(40))).toHaveLength(31);
  expect(sheetName('data', ['Data', 'data (2)'])).toBe('data (3)');
  expect(sheetName('x'.repeat(31), ['x'.repeat(31)])).toBe(`${'x'.repeat(27)} (2)`);
  expect(sheetName("''")).toBe('Sheet');
});
