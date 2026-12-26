import { expect, test } from 'vitest';
import { windowOf } from './panes.ts';
import { extentOf, scrollAt, scrolledTo } from './scrolling.ts';
import { COLUMN, environment, type SheetInput, workbookOf } from './testing.ts';

const ROW = 12.75;
const open = (sheet: SheetInput = {}) => {
  const workbook = workbookOf(sheet), window = windowOf(workbook, 0, { row: 0, column: 0 }, { width: 400, height: 200 }, environment);
  return { sheet: workbook.sheets[0]!, window, geometry: window.geometry };
};

test('from how far one has scrolled to the first cell, and back', () => {
  const { sheet, geometry } = open(), scroll = scrollAt(geometry, sheet, COLUMN * 2 + 3, ROW * 100);
  expect([scroll.row, scroll.dy, scroll.column]).toEqual([100, 0, 2]);
  expect(scroll.dx).toBeCloseTo(3);
  expect(scrolledTo(geometry, sheet, scroll)).toEqual({ x: expect.closeTo(COLUMN * 2 + 3) as number, y: ROW * 100 });
});

test('frozen rows do not scroll', () => {
  const { sheet, geometry } = open({ view: { frozenRows: 2 } });
  expect(scrollAt(geometry, sheet, 0, 0)).toMatchObject({ row: 2, dy: 0 });
  expect(scrollAt(geometry, sheet, 0, ROW * 3)).toMatchObject({ row: 5, dy: 0 });
  expect(scrolledTo(geometry, sheet, { row: 5, column: 0 })).toEqual({ x: 0, y: ROW * 3 });
});

test('there is room beyond the contents, but no million rows of it', () => {
  const { sheet, window } = open({ cells: { A500: 1 } }), { height } = extentOf(sheet, window);
  expect(height).toBeGreaterThan(ROW * 500 + 200);
  expect(height).toBeLessThan(ROW * 600);
});

test('zoomed, the window goes over the sheet more slowly, and the element is larger', () => {
  const { sheet, geometry, window } = open({ cells: { A500: 1 }, view: { frozenRows: 2 } }), scroll = scrollAt(geometry, sheet, 0, ROW * 100, 2);
  expect(scroll).toMatchObject({ row: 52, dy: 0 });
  expect(scrolledTo(geometry, sheet, scroll, 2)).toEqual({ x: 0, y: ROW * 100 });
  const plain = extentOf(sheet, window), zoomed = extentOf(sheet, { ...window, zoom: 2 });
  expect(zoomed.height - window.cells.y).toBeCloseTo(2 * (plain.height - window.cells.y));
});
