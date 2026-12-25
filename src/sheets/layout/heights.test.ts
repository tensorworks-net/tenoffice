import { expect, test } from 'vitest';
import type { CellFormat } from '../model.ts';
import { geometryOf } from './geometry.ts';
import { paintCells } from './cells.ts';
import { fittingWidth, measureRows } from './heights.ts';
import { neededHeight } from './place.ts';
import { environment, sheetOf, type SheetInput, wordsIn, workbookOf } from './testing.ts';
import { viewOf } from './view.ts';

const WRAP: CellFormat = { align: { wrap: true } }, LINE = 12.75;
const heightsOf = (input: SheetInput, rows = 3) => {
  const workbook = workbookOf(input), geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  measureRows(workbook, 0, geometry, 0, rows - 1, environment);
  return Array.from({ length: rows }, (_, row) => geometry.rows.size(row));
};

test('rows are as high as their lines, unless a height is given or they are hidden', () => {
  const text = { value: 'one two three four five', format: WRAP }; // 8 characters fit into a line, so `four five` does not
  expect(heightsOf({ cells: { A1: text, A2: text, A3: text }, rows: { 2: { height: 20 }, 3: { hidden: true } } })).toEqual([4 * LINE, 20, 0]);
  expect(heightsOf({ cells: { A1: { value: 'a\nb', format: WRAP }, A2: 'a\nb' } })).toEqual([2 * LINE, LINE, LINE]);
});

test('text is left unmeasured only if it cannot be higher than what the row has', () => {
  const words = ['a', 'bb ', 'ccc ', 'dddddd ', 'eeeeeeeeeeeeeeee ', '\n', ' ', '-'];
  const texts = Array.from({ length: 60 }, (_, i) => Array.from({ length: 1 + (i % 9) }, (_, j) => words[(i * 7 + j * (i % 5 + 1)) % words.length]).join(''));
  const workbook = workbookOf({ cells: Object.fromEntries(texts.map((value, i) => [`A${i + 1}`, { value, format: WRAP }])) });
  const view = viewOf(workbook, 0, { top: 0, left: 0, bottom: 59, right: 0 }, environment);
  for (const width of [12, 30, 64]) for (let row = 0; row < texts.length; row++) {
    const height = (known: number): number => neededHeight(view.at(row, 0), width, view.looks, {}, known), exact = height(0);
    expect(height(exact - 1)).toBe(exact);
    expect(height(1000)).toBeLessThanOrEqual(1000);
  }
});

test('merged cells do not make their row higher', () => {
  expect(heightsOf({ cells: { A1: { value: 'one two three four five', format: WRAP } }, merges: ['A1:A2'] })[0]).toBe(LINE);
});

test('turned text makes the row as high as it is long', () => {
  const [height] = heightsOf({ cells: { A1: { value: 'abcdefghij', format: { align: { rotation: 90 } } } } });
  expect(height).toBeGreaterThanOrEqual(55);
  expect(height).toBeLessThan(60);
});

test('what was measured is still known after an edit', () => {
  const cells = { A1: { value: 'one two three four five', format: WRAP } }, before = workbookOf({ cells });
  measureRows(before, 0, geometryOf(before, before.sheets[0]!, environment.fonts), 0, 5, environment);
  const after = { ...before, sheets: [sheetOf({ cells: { ...cells, B9: 1 } })] };
  expect(geometryOf(after, after.sheets[0]!, environment.fonts).rows.size(0)).toBe(4 * LINE);
});

test('the width that a column needs has room for its longest text', () => {
  const workbook = workbookOf({ cells: { A1: 'x'.repeat(20), A2: 'y' } });
  const geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  const width = fittingWidth(workbook, 0, geometry, 0, environment)!;
  expect(width).toBeGreaterThan(20);
  expect(width).toBeLessThan(23);
});

test('measuring a date and painting it go by the same calendar and language', () => {
  const workbook = workbookOf({ cells: { A1: { value: 0, format: { number: 'yyyy', align: { wrap: true } } } } });
  const old = { ...workbook, calculation: { date1904: true } };
  measureRows(old, 0, geometryOf(old, old.sheets[0]!, environment.fonts), 0, 0, environment);
  const paint = (from: typeof workbook) => wordsIn(paintCells(from, 0, { top: 0, left: 0, bottom: 0, right: 0 }, environment));
  expect(paint(old)).toEqual(['1904']);
  expect(paint(workbook)).toEqual(['1900']);
});

test('where another font stands in for the usual one, a line is as high as the file says', () => {
  const heights = (rowHeight: number, resolve = (_: string): string => 'Other'): readonly number[] => {
    const workbook = workbookOf({ cells: { A1: 'one line', A2: { value: 'a\nb', format: WRAP } }, defaults: { rowHeight } }), fonts = { ...environment.fonts, resolve };
    const geometry = geometryOf(workbook, workbook.sheets[0]!, fonts);
    measureRows(workbook, 0, geometry, 0, 1, { ...environment, fonts });
    return [geometry.rows.size(0), geometry.rows.size(1)];
  };
  expect(heights(11.25)).toEqual([11.25, 2 * LINE]);
  expect(heights(11.25, (family) => family)).toEqual([LINE, 2 * LINE]);
  expect(heights(8)).toEqual([LINE, 2 * LINE]);             // nothing to do with the font
});
