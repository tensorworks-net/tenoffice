import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { formatOf } from '../format.ts';
import { GridBuilder } from '../grid.ts';
import type { CellBorder, CellFormat } from '../model.ts';
import { spreadBorders } from './merged-borders.ts';

const line: CellBorder = { style: 'double' }, none: CellBorder = { style: 'none' }, { styles } = createWorkbook();
const spread = (cells: readonly (readonly [number, number, CellFormat])[], merge: string, named: Record<string, CellFormat> = {}) => {
  const builder = new GridBuilder(), own = Object.fromEntries(Object.entries(named).map(([name, format]) => [name, { format }]));
  for (const [row, column, format] of cells) builder.cell(row, column, { format });
  const before = builder.build(), grid = spreadBorders(before, [merge], { styles: { ...styles, ...own } });
  return { isSame: grid === before, at: (row: number, column: number) => formatOf({ grid }, row, column) };
};

test('the lines of the first cell go around all that it covers', () => {
  const { at } = spread([[0, 0, { borders: { left: line, right: line, top: line, bottom: line } }], [1, 2, { font: { bold: true }, borders: { right: none, bottom: none } }]], 'A1:C2');
  expect(at(0, 1)).toEqual({ borders: { top: line } });
  expect(at(0, 2)).toEqual({ borders: { top: line, right: line } });
  expect(at(1, 0)).toEqual({ borders: { left: line, bottom: line } });
  expect(at(1, 2)).toEqual({ font: { bold: true }, borders: { right: line, bottom: line } });
  expect(at(0, 3)).toBeUndefined();
});

test('lines that a named style gives count as well', () => {
  const { at } = spread([[0, 0, { style: 'Title' }], [0, 1, { style: 'Boxed' }]], 'A1:B1', { Title: { borders: { bottom: line } }, Boxed: { borders: { right: line, bottom: line } } });
  expect(at(0, 1)).toEqual({ style: 'Boxed', borders: { right: none } });
});

test('nothing changes where there are no lines, or the same', () => {
  expect(spread([[0, 0, { font: { bold: true } }]], 'A1:C3').isSame).toBe(true);
  expect(spread([[0, 0, { borders: { top: line } }], [0, 1, { borders: { top: line } }]], 'A1:B1').isSame).toBe(true);
});
