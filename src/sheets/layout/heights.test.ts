import { expect, test, vi } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { internFormat, NORMAL } from '../format.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { CellFormat, Workbook } from '../model.ts';
import { cellName } from '../refs.ts';
import { geometryOf } from './geometry.ts';
import { paintCells } from './cells.ts';
import { fittingWidth, measureRows } from './heights.ts';
import { inPixels } from './in-pixels.ts';
import { neededHeight } from './place.ts';
import { environment, sheetOf, type SheetInput, wordsIn, workbookOf } from './testing.ts';
import { viewOf } from './view.ts';

const WRAP: CellFormat = { align: { wrap: true } }, LINE = 12.75;
const heightsOf = (input: SheetInput, rows = 3, rest: Partial<Workbook> = {}) => heightsIn(workbookOf(input, rest), rows);
const heightsIn = (workbook: Workbook, rows: number, by = environment) => {
  const geometry = geometryOf(workbook, workbook.sheets[0]!, by.fonts);
  measureRows(workbook, 0, geometry, 0, rows - 1, by);
  return Array.from({ length: rows }, (_, row) => geometry.rows.size(row));
};

test('rows are as high as their lines, unless a height is given or they are hidden', () => {
  const text = { value: 'one two three four five', format: WRAP }; // 8 characters fit into a line, so `four five` does not
  expect(heightsOf({ cells: { A1: text, A2: text, A3: text }, rows: { 2: { height: 20, custom: true }, 3: { hidden: true } } })).toEqual([4 * LINE, 20, 0]);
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

test('in an OpenDocument a cell that is a link and nothing else is one line high', () => {
  const cell = { value: 'one two three four five', format: WRAP }, links = [{ range: 'A1', link: { url: 'https://example.org' } }];
  expect(heightsOf({ cells: { A1: cell }, links }, 1, { dialect: 'opendocument' })[0]).toBeLessThan(2 * LINE);
  expect(heightsOf({ cells: { A1: cell }, links }, 1)[0]).toBeGreaterThan(2 * LINE);
  expect(heightsOf({ cells: { A1: cell } }, 1, { dialect: 'opendocument' })[0]).toBeGreaterThan(2 * LINE);
});

test('merged cells do not make their row higher', () => {
  expect(heightsOf({ cells: { A1: { value: 'one two three four five', format: WRAP } }, merges: ['A1:A2'] })[0]).toBe(LINE);
});

// OldIssue11573_BlankValues.xlsx
test('cells in a hidden column count as if it were shown, but not in an OpenDocument', () => {
  const large = { format: { font: { size: 20 } } }, input: SheetInput = { cells: { A1: 'a', B1: large, B2: { value: 'one two three four five', format: WRAP } }, columns: { B: { hidden: true } } };
  const shown = heightsOf({ ...input, columns: {} }, 2);
  expect(shown[0]).toBeGreaterThan(1.5 * LINE);
  expect(shown[1]).toBe(4 * LINE);
  expect(heightsOf(input, 2)).toEqual(shown);
  for (const height of heightsOf(input, 2, { dialect: 'opendocument' })) expect(height).toBeLessThan(1.2 * LINE);
});

test('the letters of a column count where a row has no cell in it, even in hidden columns', () => {
  const columns = { C: { hidden: true, format: { font: { size: 20 } } } };
  const cells = { A1: 'a', C1: 'b', A2: 'a', A3: 'a' };
  const [filled, empty, formatted, absent] = heightsOf({ cells, columns, rows: { 3: { format: {} } } }, 4);
  expect([filled, formatted, absent]).toEqual([LINE, LINE, LINE]);
  expect(empty).toBeGreaterThan(1.5 * LINE);
});

test('all columns of an xls can have smaller letters than Normal', () => {
  const builder = new GridBuilder(), format = internFormat({ font: { size: 8 } }), workbook = workbookOf({ defaults: { rowHeight: 10, heightFromColumns: true } });
  builder.cell(0, 0, { value: 'a', format });
  builder.columns(0, MAX_COLUMNS, { format });
  expect(heightsIn({ ...workbook, sheets: [{ ...workbook.sheets[0]!, grid: builder.build() }] }, 2)).toEqual([9.75, 9.75]);
});

test('only an xls counts a single tall column for rows missing from the file', () => {
  const columns = { C: { format: { font: { size: 20 } } } }, cells = { A1: 'x', A3: 'x' };
  const [one, gap, three] = heightsOf({ cells, columns });
  expect([one, gap]).toEqual([three, LINE]);
  expect(heightsOf({ cells, columns, defaults: { heightFromColumns: true } })).toEqual([one, one, one]);
});

test('the first and last rows can follow a tall column even in a sheet without cells', () => {
  const columns = { C: { format: { font: { size: 20 } } } }, rows = { 1: {}, [MAX_ROWS]: {} };
  const book = workbookOf({ columns, rows }), sheet = book.sheets[0]!, geometry = geometryOf(book, sheet, environment.fonts);
  const resize = vi.spyOn(geometry.rows, 'resize');
  expect(measureRows(book, 0, geometry, 0, MAX_ROWS - 1, environment)).toBe(true);
  const [line] = heightsOf({ columns, rows, cells: { A2: 'x' } });
  expect([geometry.rows.size(0), geometry.rows.size(1), geometry.rows.size(MAX_ROWS - 1)]).toEqual([line, LINE, line]);
  expect(resize).toHaveBeenCalledTimes(2);
});

test('a taller column does not shorten rows saved in whole lines of the normal font', () => {
  const columns = { C: { format: { font: { size: 20 } } } }, cells = { A1: { value: 'abc def ghi', format: WRAP } };
  const rows = { 1: { height: 4 * LINE } };
  expect(heightsOf({ cells, rows, columns, defaults: { heightFromColumns: true } }, 1)).toEqual([4 * LINE]);
});

test('measuring the visible rows skips a hidden stretch down to the last row', () => {
  const builder = new GridBuilder(), workbook = workbookOf();
  builder.rows(0, MAX_ROWS - 1, { hidden: true });
  builder.cell(MAX_ROWS - 1, 0, { value: 'a\nb', format: WRAP });
  const grid = builder.build(), book = { ...workbook, sheets: [{ ...workbook.sheets[0]!, grid }] };
  const geometry = geometryOf(book, book.sheets[0]!, environment.fonts);
  const read = vi.spyOn(grid, 'row');
  measureRows(book, 0, geometry, 0, MAX_ROWS - 1, environment);
  expect(geometry.rows.total).toBe(2 * LINE);
  expect(read.mock.calls.length).toBeLessThan(50);
});

test('a million-row selection measures stored rows and restores the height of a cleared cell', () => {
  const columns = { C: { format: { font: { size: 20 } } } }, rows = { 6: {}, 7: { hidden: true } };
  const cells = { A1: 'x', XFD1048576: { value: 'a\nb\nc', format: WRAP } };
  const book = workbookOf({ columns, rows, cells }), sheet = book.sheets[0]!, geometry = geometryOf(book, sheet, environment.fonts);
  const read = vi.spyOn(sheet.grid, 'cells'), sized = vi.spyOn(geometry.rows, 'resize');
  expect(measureRows(book, 0, geometry, 0, MAX_ROWS - 1, environment)).toBe(true);
  expect(read.mock.calls.length).toBeLessThan(10);
  expect(sized).toHaveBeenCalledTimes(3);
  expect(geometry.rows.size(5)).toBeGreaterThan(LINE);
  expect(geometry.rows.size(6)).toBe(0);
  expect(geometry.rows.size(MAX_ROWS - 1)).toBe(3 * LINE);
  const next = sheetOf({ columns, rows, cells: { A1: 'x' } }), after = { ...book, sheets: [next] };
  const updated = geometryOf(after, next, environment.fonts);
  expect(updated.rows.size(MAX_ROWS - 1)).toBe(3 * LINE);
  measureRows(after, 0, updated, 0, MAX_ROWS - 1, environment);
  expect(updated.rows.size(MAX_ROWS - 1)).toBe(LINE);
  expect(updated.rows.size(5)).toBe(geometry.rows.size(5));
});

test('a wide sheet looks for cells only in the rows that show', () => {
  const builder = new GridBuilder(), workbook = workbookOf();
  builder.rows(1, 2000, { hidden: true });
  builder.cell(0, 0, { value: 'a' });
  builder.cell(2001, 256, { value: 'a\nb', format: WRAP });
  const grid = builder.build(), book = { ...workbook, sheets: [{ ...workbook.sheets[0]!, grid }] };
  const geometry = geometryOf(book, book.sheets[0]!, environment.fonts), read = vi.spyOn(grid, 'cells');
  measureRows(book, 0, geometry, 0, 2001, environment);
  expect(geometry.rows.size(2001)).toBe(2 * LINE);
  expect(read.mock.calls.length).toBeLessThan(50);
});

test('wrapping uses the widths measured by Excel when Calibri is missing', () => {
  const font = { family: 'Calibri', size: 9 }, fonts = fixedFonts();
  const substitute = inPixels({ ...fonts, resolve: () => 'Carlito' });
  expect(substitute.width('A0 ', font)).toBe((7 + 6 + 3) * 0.75);
  expect(inPixels(fonts).width('A0 ', font)).toBe(fonts.width('A0 ', font));
  expect(substitute.width('A0 ', { ...font, bold: true })).toBe(fonts.width('A0 ', font));
  expect(substitute.width('A0é', font)).toBe(fonts.width('A0é', font));
});

test('the last pixel at which AutoFit breaks a line in Calibri, measured in Excel 2021', () => {
  const fonts = { ...fixedFonts(), resolve: () => 'Carlito' };
  for (const [size, value, pixels] of [
    [8, 'W'.repeat(5), 57], [8, '0'.repeat(40), 253], [11, 'Book-125'.repeat(10), 595], [12, 'abc'.repeat(20), 481],
  ] as const) {
    const cell = { value, format: { ...WRAP, font: { size } } };
    const at = (width: number) => heightsIn(workbookOf({ cells: { A1: cell }, columns: { A: { width: width / 7 } } }), 1, { ...environment, fonts })[0]!;
    expect(at(pixels - 1)).toBeGreaterThan(at(pixels));
    expect(at(pixels)).toBe(at(pixels * 2));
  }
});

test('Excel AutoFit uses Arial screen widths and reserves two extra pixels for 12 pt', () => {
  const only = { value: 'W', format: { ...WRAP, font: { font: { latin: 'Arial' }, size: 10 } } };
  expect(heightsOf({ cells: { A1: only }, columns: { A: { width: 1.5 } } }, 1)).toEqual([LINE]);
  for (const [size, value, pixels] of [
    [8, 'abc'.repeat(20), 377], [9, 'QAQ Validation yyyy Supply Plan LXLX', 216], [10, 'Book-125'.repeat(10), 574],
    [10, 'a'.repeat(25) + '     ', 186], [10, ' ' + 'a'.repeat(25), 190],
    [11, '0'.repeat(40), 336], [12, 'i'.repeat(20), 89], [12, 'Book-125'.repeat(5), 364],
  ] as const) {
    const cell = { value, format: { ...WRAP, font: { font: { latin: 'Arial' }, size } } };
    const at = (width: number) => heightsOf({ cells: { A1: cell }, columns: { A: { width: width / 7 } } }, 1)[0]!;
    expect(at(pixels - 1)).toBeGreaterThan(at(pixels));
    expect(at(pixels)).toBe(at(pixels * 2));
  }
});

test('Arial AutoFit counts the minimum lines of each paragraph between manual breaks', () => {
  const sample = 'a'.repeat(167), font = { font: { latin: 'Arial' }, size: 10 };
  const at = (pixels: number) => {
    const cells = { A1: { value: [sample, '', sample, '', sample, '', sample].join('\n'), format: { ...WRAP, font } } };
    return heightsOf({ cells, columns: { A: { width: pixels / 7 } } }, 1)[0]!;
  };
  // Excel 2021 gives each of the four paragraphs one extra line at 1,214 pixels.
  expect(at(1214)).toBe(11 * 12.75);
  expect(at(1215)).toBe(7 * 12.75);
});

test('Arial AutoFit counts spaces between words and removes the indent before reserving room for wrapping', () => {
  // Generated paragraphs measured in Excel 2021, with Arial 10 as Normal.
  const font = { font: { latin: 'Arial' }, size: 10 };
  const fonts = fixedFonts(), by = { ...environment, fonts: { ...fonts, width: (text, face) => text === ' ' ? 3 : fonts.width(text, face) } satisfies Fonts };
  const values = [
    '15 - Winter walk excellent. shelter,  calm for excellent. MORNING excellent. for shelter,  calm excellent.',
    "15 - day's correct: over First One over everyone over One First over correct: day's One One day's",
  ];
  const at = (width: number, bold: boolean, indent: number) => {
    const format: CellFormat = { font: { ...font, bold }, align: { wrap: true, horizontal: 'left', indent } };
    const cells = { A1: { value: values[0]!, format }, A2: { value: values[1]!, format } };
    const rows = { 1: { height: 2 * LINE }, 2: { height: 2 * LINE } };
    return heightsIn(workbookOf({ cells, rows, columns: { A: { width: width / 7 } } }, { styles: { Normal: { format: { font } } } }), 2, by);
  };
  expect(at(215, false, 0)).toEqual([4 * LINE, 3 * LINE]);
  expect(at(215, true, 0)).toEqual([4 * LINE, 4 * LINE]);
  expect(at(215, false, 2)).toEqual([4 * LINE, 4 * LINE]);
  expect(at(386, true, 2)).toEqual([3 * LINE, 2 * LINE]);
});

test('Arial AutoFit breaks a paragraph at spaces using the screen widths of whole words', () => {
  const value = 'space Terms fees space Current Monday Example Current Note Terms Terms Note';
  const cells = { A1: { value, format: { ...WRAP, font: { font: { latin: 'Arial' }, size: 10 } } } };
  for (const [pixels, lines] of [[120, 5], [181, 4], [221, 3], [291, 2]] as const) {
    expect(heightsOf({ cells, columns: { A: { width: pixels / 7 } } }, 1)).toEqual([lines * 12.75]);
  }
  const rows = { 1: { height: 3 * LINE }, 2: { height: 3 * LINE, custom: true }, 3: { height: 6 * LINE } };
  expect(heightsOf({ cells: { ...cells, A2: cells.A1, A3: cells.A1 }, columns: { A: { width: 181 / 7 } }, rows }))
    .toEqual([4 * LINE, 3 * LINE, 6 * LINE]);
});

test('AutoFit wraps Latin text in MS PGothic at Excel screen widths before printing', () => {
  const styles = { Normal: { format: { font: { font: { latin: 'ＭＳ Ｐゴシック' }, size: 11 } } } };
  for (const [size, value, pixels] of [
    [8, 'abc'.repeat(25), 417], [9, 'W'.repeat(17), 162], [10, 'abc'.repeat(25), 494],
    [11, '0'.repeat(37), 310], [12, 'W'.repeat(17), 215],
  ] as const) {
    const cell = { value, format: { ...WRAP, font: { size } } };
    const at = (width: number) => heightsOf({ cells: { A1: cell }, columns: { A: { width: width / 8 } } }, 1, { styles })[0]!;
    expect(at(pixels - 1)).toBeGreaterThan(at(pixels));
    expect(at(pixels)).toBe(at(pixels * 2));
  }
});

test('in a column font a wrapped cell may need another line beyond the ones the file remembers', () => {
  const font = { font: { latin: '바탕' }, size: 9 }, format = { font, align: { wrap: true } };
  const widths = inPixels(Object.freeze(fixedFonts()));
  expect(widths.width('a -', { family: 'Batang', size: 9 })).toBe((7 + 4 + 6) * 0.75);
  expect(widths.width('a -', { family: '바탕', size: 9 })).toBe((7 + 4 + 6) * 0.75);
  const builder = new GridBuilder(), workbook = workbookOf({ defaults: { rowHeight: 11.25, heightFromColumns: true } });
  builder.columns(0, MAX_COLUMNS, { format, width: 9.25 });
  builder.rows(0, 2, { height: 45 });
  builder.cell(0, 0, { value: 'Economic History and Conditions', format });
  builder.cell(1, 0, { value: 'Just one line', format });
  const narrow = builder.build(), wide = narrow.edited({ cells: [[1, 256, { value: 'x', format }]] });
  for (const grid of [narrow, wide]) {
    expect(heightsIn({ ...workbook, sheets: [{ ...workbook.sheets[0]!, grid }] }, 2)).toEqual([56.25, 45]);
  }
});

test('a thick border that the row knows of takes a pixel, but not of a height that was set', () => {
  expect(heightsOf({ cells: { A1: 'a', A2: 'a', A3: 'a' }, rows: { 1: { thickBottom: true }, 2: { thickTop: true, thickBottom: true }, 3: { thickTop: true, height: 20, custom: true } } })).toEqual([LINE + 0.75, LINE + 1.5, 20]);
});

test('turned text makes the row as high as it is long', () => {
  const [height] = heightsOf({ cells: { A1: { value: 'abcdefghij', format: { align: { rotation: 90 } } } } });
  expect(height).toBeGreaterThanOrEqual(55);
  expect(height).toBeLessThan(60);
});

test('a stale single-line height for turned text is measured again unless set by hand', () => {
  const turned = { value: 'Test 5', format: { align: { rotation: 90 } } };
  const height = 12.6425, rows = { 1: { height }, 2: { height, custom: true }, 3: { height } };
  const sizes = heightsOf({ cells: { A1: turned, A2: turned, A3: 'Test 5', A4: turned }, defaults: { rowHeight: 12.8 }, rows }, 4);
  expect(sizes[0]).toBeGreaterThan(2 * height);
  expect(sizes).toEqual([sizes[3], height, height, sizes[3]]);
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
    const usual = workbookOf({ cells: { A1: 'one line', A2: { value: 'a\nb', format: WRAP } }, defaults: { rowHeight } }), fonts = { ...environment.fonts, resolve };
    const workbook = { ...usual, styles: { ...usual.styles, [NORMAL]: { name: NORMAL, format: { font: { font: { latin: 'Nobody' }, size: 10 } } } } };
    const geometry = geometryOf(workbook, workbook.sheets[0]!, fonts);
    measureRows(workbook, 0, geometry, 0, 1, { ...environment, fonts });
    return [geometry.rows.size(0), geometry.rows.size(1)];
  };
  const line = 11.25;                      // of the one that stands in
  expect(heights(10)).toEqual([10, 2 * line]);
  expect(heights(10, (family) => family)).toEqual([line, 2 * line]);
  expect(heights(8)).toEqual([line, 2 * line]);             // nothing to do with the font
});

test('rows are measured again if they had other heights where the file was saved, as Excel does', () => {
  const text = { value: 'one two three four five', format: WRAP }, small: CellFormat = { font: { size: 8 } };
  const rows = { 1: { height: 12 }, 2: { height: 36 }, 3: { height: 36, custom: true }, 4: { height: 24 }, 5: { height: 9, format: small } };
  const sheet = (rowHeight: number): SheetInput => ({ cells: { A1: 'a', A2: text, A3: 'a', A5: { value: 'a', format: small } }, rows, defaults: { rowHeight } });
  expect(heightsOf(sheet(12), 6)).toEqual([LINE, 4 * LINE, 36, LINE, 9.75, LINE]); // Excel for the Mac says 12 for Arial 10
  expect(heightsOf(sheet(LINE), 6)).toEqual([12, 36, 36, 24, 9, LINE]);
  const lines = { cells: { A1: text, A2: text }, rows: { 1: { height: 5 * LINE }, 2: { height: 5.2 * LINE } }, defaults: { rowHeight: 12 } };
  expect(heightsOf(lines, 2)).toEqual([5 * LINE, 4 * LINE]); // so many lines as they are here were measured as here
});

test('a row is measured again if the file gives it one line for a text that takes several', () => {
  const text = { value: 'one two three four five', format: WRAP }, rows = { 1: { height: LINE }, 2: { height: LINE, custom: true }, 3: { height: LINE }, 4: { height: 1.5 * LINE } };
  const sheet = (value: string): SheetInput => ({ cells: { A1: { ...text, value }, A2: text, A3: text.value, A4: text }, rows, defaults: { rowHeight: LINE } });
  expect(heightsOf(sheet(text.value), 4)).toEqual([4 * LINE, LINE, LINE, 1.5 * LINE]);
  expect(heightsOf(sheet('one'), 4)[0]).toBe(LINE);
});

// Of 25 workbooks in Excel 2021, .xlsx and .xlsb: 24|24|24 without a height in any row, 15|26.25|60 as soon as one row had one.
test('a height that was chosen for all rows holds for those with text until one of them has a height of its own', () => {
  const large = { cells: { A1: { value: 'a', format: { font: { size: 30 } } } } }, chosen = { rowHeight: 24, custom: true };
  expect(heightsOf({ ...large, defaults: chosen })).toEqual([24, 24, 24]);
  expect(heightsOf({ ...large, defaults: { rowHeight: 24 } })[0]).toBeGreaterThan(30);
  const cells = { A1: { value: 'a', format: { font: { size: 30 } } }, A3: 'a' };
  const [first, ...others] = heightsOf({ cells, defaults: chosen, rows: { 2: { height: 30, custom: true }, 4: { level: 1 } } }, 5);
  expect(first).toBeGreaterThan(30);
  expect(others).toEqual([30, LINE, LINE, 24]);             // the last is not in the file
});

test('in an OpenDocument every row is measured again that was not set by hand', () => {
  const text = { value: 'one two three four five', format: WRAP }, large: CellFormat = { font: { size: 20 } };
  const [small, one, four] = [13.78, 24.43, 46.23]; // lines of 11 and 20 points, in hundredths of a millimeter
  const heights = (cells: SheetInput['cells'], more: SheetInput = {}, count = 3) =>
    heightsOf({ cells: cells!, ...more }, count, { dialect: 'opendocument' }).map((height) => Math.round(height * 100) / 100);
  const high = { 1: { height: 40 }, 2: { height: 40 }, 3: { height: 40 } };
  expect(heights({ A1: { value: 'a', format: large }, B3: 'end' }, { rows: high })).toEqual([one, small, small]); // an empty one has the default font
  expect(heights({ A1: 'a', A2: 'a', A3: 'a' }, { rows: { 1: { height: 40, custom: true }, 2: { height: 40, hidden: true } } })).toEqual([40, 0, small]);
  expect(heights({ A1: text, A2: { format: large } }, {}, 2)).toEqual([four, one]);
  // The one in the file stays if it takes as many pixels.
  expect(heights({ A1: 'a', A2: 'a', A3: 'a' }, { rows: { 1: { height: 14 }, 2: { height: 14.3 }, 3: { height: 13 } } })).toEqual([13.97, small, small]);
  expect(heights({ A1: { value: 'a', format: { font: { size: 12 } } } }, { rows: { 1: { height: 15.2496 } } }, 1)).toEqual([15.22]); // 20 pixels to the twip
  expect(heights({ B2: 'end' }, { rows: { 1: { format: large }, 2: { format: { font: { size: 8 } } } } }, 2)).toEqual([one, small]);
  // Of merged cells those count that are in one row only.
  expect(heights({ A1: { value: 'a', format: large }, A2: { value: 'a', format: large }, A3: 'a' }, { merges: ['A1:B1', 'A2:A3'] })).toEqual([one, small, small]);
  expect(heights({ A1: { value: 'a', format: { align: { padding: 2.99 } } } }, {}, 1)[0]! - small).toBeCloseTo(4, 1);
});

test('in an OpenDocument one line is measured only if it has letters of East Asia and others', () => {
  const plain = fixedFonts(), fonts: Fonts = { ...plain, families: (text, { family }) => (/\p{Script=Han}/u.test(text) ? [family, 'Tall'] : [family]), metrics: (font) => { const { ascent, ...rest } = plain.metrics(font); return { ...rest, ascent: font.family === 'Tall' ? 2 * ascent : ascent }; } };
  const format: CellFormat = { font: { font: { latin: 'Low' }, size: 11 } };
  const [both, asian, latin] = heightsIn(workbookOf({ cells: { A1: { value: '桜 (Sakura)', format }, A2: { value: '桜橋', format }, A3: { value: 'Sakura', format } } }, { dialect: 'opendocument' }), 3, { ...environment, fonts });
  expect(asian).toBe(latin);
  expect(both).toBeGreaterThan(1.4 * latin!);
});

test('in an OpenDocument the letters of cells count that are not there, as far as the program that wrote it has columns', () => {
  const least = (columns: number): number => {
    const builder = new GridBuilder(), format = internFormat({ font: { size: 8 } }), workbook = workbookOf({}, { dialect: 'opendocument' });
    builder.cell(0, 0, { value: 'a', format });
    builder.columns(0, columns, { format });
    return heightsIn({ ...workbook, sheets: [{ ...workbook.sheets[0]!, grid: builder.build() }] }, 1)[0]!;
  };
  expect(least(1024)).toBeCloseTo(12.78, 1);
  expect(least(1000)).toBeCloseTo(13.78, 1);
});

test('a row that is formatted up to the last column is measured by its texts and one empty cell of each format', () => {
  const size = (size: number): CellFormat => ({ font: { size } }), empty = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [cellName(0, i + 2), { format: size(i === 300 ? 40 : 10) }]));
  const heights = (cells: SheetInput['cells']) => heightsOf({ cells: { ...cells, SZ3: { format: size(10) } } });
  const [first, second] = heights({ ...empty, A2: { value: 'one two three four five', format: WRAP } });
  expect(first).toBeGreaterThan(40);
  expect(second).toBe(4 * LINE);
  expect(heights({ ...empty, C1: { value: 'high', format: size(60) } })[0]).toBeGreaterThan(60);
});
