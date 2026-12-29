import { expect, test } from 'vitest';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { richText } from '../../core/text/text.ts';
import type { CellFormat, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { paintCells, type PaintOptions } from './cells.ts';
import { COLUMN, environment, fillsIn, leaves, type SheetInput, textsIn, wordsIn, workbookOf } from './testing.ts';

const PAPER: PaintOptions = { pixel: 0, gridLines: false };
const paint = (sheet: SheetInput, area = 'A1:D4', options = PAPER) => paintCells(workbookOf(sheet), 0, parseRange(area)!, environment, options);
const solid = (rgb: string): CellFormat => ({ fill: { type: 'pattern', pattern: 'solid', color: { rgb } } });

test('text begins on the left, numbers end on the right, truth values are in the middle', () => {
  const [text, number, truth] = textsIn(paint({ cells: { A1: 'ab', B1: 12, C1: true } }));
  expect(text!.x).toBeCloseTo(1.5);
  expect(number!.x + 11).toBeCloseTo(2 * COLUMN - 2.25, 1);
  expect(truth!.x + 11).toBeCloseTo(2.5 * COLUMN - 0.375, 1);
});

test('a reversed byte order mark prints as a space and remains in the cell value', () => {
  const value = '\ufffeabc', book = workbookOf({ cells: { A1: value } });
  expect(wordsIn(paintCells(book, 0, parseRange('A1')!, environment, PAPER))).toEqual([' abc']);
  expect(book.sheets[0]!.grid.cell(0, 0)?.value).toBe(value);
  expect(wordsIn(paint({ cells: { A1: richText('ab\ufffecd') } })).join('')).toBe('ab cd');
});

test('text goes on over empty cells and is cut at the next that has something', () => {
  const long = 'x'.repeat(30);
  expect(textsIn(paint({ cells: { A1: long } }))[0]!.clip).toBeUndefined();
  expect(textsIn(paint({ cells: { A1: long, C1: 1 } }))[0]!.clip!.width).toBeCloseTo(2 * COLUMN);
  expect(textsIn(paint({ cells: { A1: long, B1: { formula: '""', value: '' } } }))[0]!.clip!.width).toBeCloseTo(COLUMN);
});

test('text from beside the area reaches into it, from both sides', () => {
  expect(wordsIn(paint({ cells: { A1: 'x'.repeat(30) } }, 'B1:B1'))).toEqual(['x'.repeat(30)]);
  expect(wordsIn(paint({ cells: { D1: { value: 'x'.repeat(30), format: { align: { horizontal: 'right' } } } } }, 'B1:B1'))).toEqual(['x'.repeat(30)]);
  expect(wordsIn(paint({ cells: { A1: 'short' } }, 'B1:B1'))).toEqual([]);
  expect(wordsIn(paint({ cells: { A1: 'x'.repeat(30), B1: 'y' } }, 'C1:C1'))).toEqual([]);
  const far = 'x'.repeat(400); // over 40 columns
  expect(wordsIn(paint({ cells: { A1: far } }, 'AE1:AE1'))).toEqual([far]);
  for (const between of ['B1', 'I1', 'J1', 'K1', 'AD1']) expect(wordsIn(paint({ cells: { A1: far, [between]: 1 } }, 'AE1:AE1'))).toEqual([]);
});

test('a number that does not fit is written with fewer digits, or as #', () => {
  expect(wordsIn(paint({ cells: { A1: 0.123456789 } }))).toEqual(['0.123457']);
  expect(wordsIn(paint({ cells: { A1: 123456789012 } }))).toEqual(['1.23E+11']);
  expect(wordsIn(paint({ cells: { A1: { value: 1e9, format: { number: '#,##0.00' } } } }))).toEqual(['########']);
  const open = workbookOf({ cells: { A1: { value: 1e9, format: { number: '#,##0.00' } } } }, { dialect: 'opendocument' });
  expect(wordsIn(paintCells(open, 0, parseRange('A1')!, environment, PAPER))).toEqual(['###']);
});

test.each([0, 1e-12])('overflow and fill with a glyph whose width is %s', (advance) => {
  const fonts: Fonts = { ...environment.fonts, width: (text, font, options) =>
    text === '#' || text === '-' ? advance : environment.fonts.width(text, font, options) };
  const sheet = workbookOf({ cells: {
    A1: { value: 1e9, format: { number: '#,##0.00' } },
    B1: { value: 32, format: { number: '*-0' } },
  } });
  expect(wordsIn(paintCells(sheet, 0, parseRange('A1:B1')!, { ...environment, fonts }, PAPER))).toEqual(['#', '32']);
});

test('in an OpenDocument a number has all the digits that there is room for between the sides of its cell, or as many decimals as the file says', () => {
  const shown = (value: number, width: number, rest: Partial<Workbook> = { dialect: 'opendocument' }) =>
    wordsIn(paintCells(workbookOf({ cells: { A1: value }, columns: { A: { width } } }, rest), 0, parseRange('A1')!, environment, PAPER)).join();
  expect([shown(1 / 3, 20), shown(1 / 3, 20, {})]).toEqual(['0.333333333333333', '0.333333333']);
  expect([shown(-643.7177803, 20), shown(-643.7177803, 20, { dialect: 'opendocument', calculation: { decimals: 2 } })]).toEqual(['-643.7177803', '-643.72']);
  // Nine characters are as wide as the whole column.
  expect([shown(559048.18, 9.3), shown(559048.18, 9.3, {}), shown(559048.18, 11)]).toEqual(['559048.2', '559048.18', '559048.18']);
});

test('merged cells show the first of them over all their room', () => {
  const scene = paint({ cells: { A1: { value: 'ab', format: { align: { horizontal: 'center' }, ...solid('FF0000') } }, B1: 'hidden' }, merges: ['A1:B2'] });
  expect(textsIn(scene)).toHaveLength(1);
  expect(textsIn(scene)[0]!.x + 5.5).toBeCloseTo(COLUMN, 0);
  expect(fillsIn(scene)).toEqual([{ color: 'FF0000', box: { x: 0, y: 0, width: expect.closeTo(2 * COLUMN) as number, height: 25.5 } }]);
});

test('merged cells are seen in an area that has only some of them', () => {
  expect(wordsIn(paint({ cells: { A1: 'ab' }, merges: ['A1:C3'] }, 'B2:B2'))).toEqual(['ab']);
});

test('cells of one color are one box', () => {
  const fills = fillsIn(paint({ cells: { A1: { format: solid('00FF00') }, B1: { format: solid('00FF00') }, A2: { format: solid('00FF00') }, B2: { format: solid('00FF00') } } }));
  expect(fills).toHaveLength(1);
  expect(fills[0]!.box.height).toBe(25.5);
});

test('the lines of the grid are not seen around filled cells and under text', () => {
  const lines = (cells: SheetInput['cells']): number => leaves(paint({ cells }, 'A1:C1', { pixel: 0, gridLines: true }))
    .filter((item) => item.type === 'path' && item.stroke).flatMap((item) => (item.type === 'path' ? item.path : [])).length;
  expect(lines({})).toBe(12);                        // four down, two across
  expect(lines({ B1: { format: solid('FF0000') } })).toBe(12); // two down; across there are two pieces each
  expect(lines({ A1: 'x'.repeat(15) })).toBe(10);
});

test('text is not cut in the row that has room for it', () => {
  expect(textsIn(paint({ cells: { A1: 'ab' }, rows: { 1: { height: 12.75 } } }))[0]!.clip).toBeUndefined();
  expect(textsIn(paint({ cells: { A1: 'ab' }, rows: { 1: { height: 8 } } }))[0]!.clip!.height).toBe(8);
});

test('text in the middle over several cells', () => {
  const across: CellFormat = { align: { horizontal: 'centerContinuous' } };
  const [text] = textsIn(paint({ cells: { A1: { value: 'ab', format: across }, B1: { format: across }, C1: { format: across } } }));
  expect(text!.x + 5.5).toBeCloseTo(1.5 * COLUMN, 0);
  // The same from beside the area.
  expect(textsIn(paint({ cells: { A1: { value: 'ab', format: across }, B1: { format: across }, C1: { format: across } } }, 'B1:B1'))[0]!.x).toBe(text!.x);
});

test('a sheet from right to left has its first column on the right', () => {
  const [a, b] = textsIn(paint({ cells: { A1: 1, B1: 2 }, view: { rtl: true } })).sort((one, other) => Number(one.text) - Number(other.text));
  expect(a!.x).toBeCloseTo(-2.25 - 5.5, 1);
  expect(b!.x).toBeCloseTo(-COLUMN - 2.25 - 5.5, 1);
});

test('formulas are shown instead of results, and zeros are not, if the sheet says so', () => {
  expect(wordsIn(paint({ cells: { A1: { value: 3, formula: '1+2' } }, view: { formulas: true } }))).toEqual(['=1+2']);
  expect(wordsIn(paint({ cells: { A1: 0, B1: 1 }, view: { zeros: false } }))).toEqual(['1']);
});

test('the cell that is being edited has no text, and errors can be left out', () => {
  expect(wordsIn(paint({ cells: { A1: 'ab', B1: 'cd' } }, 'A1:B1', { ...PAPER, editing: { row: 0, column: 0 } }))).toEqual(['cd']);
  expect(wordsIn(paint({ cells: { A1: { error: '#N/A' } } }, 'A1:B1', { ...PAPER, errors: 'dash' }))).toEqual(['--']);
});

test('a slanted cell leans into the cells beside it, which may be painted without it', () => {
  const format = { align: { rotation: 45 }, ...solid('FF0000') }, rows = { 1: { height: 80 } };
  const input: SheetInput = { cells: { A1: { value: 'ab', format: { ...format, borders: { top: { style: 'thin' } } } } }, rows };
  const [leaning] = fillsIn(paint(input, 'B1:B1'));
  expect(leaning).toMatchObject({ color: 'FF0000', box: { x: 0, width: expect.closeTo(COLUMN + 80) as number } });
  expect(fillsIn(paint(input, 'E1:E1'))).toEqual([]);
  const [upright] = fillsIn(paint({ cells: { A1: { value: 'ab', format } }, rows }, 'B1:B1')); // without a border
  expect(upright!.box.width).toBeCloseTo(COLUMN);
});

const BLUE = { type: 'solid', color: [0, 0, 128, 1] };
test('links in OpenDocument workbooks look like links: the whole text of a cell, or the part that is one', () => {
  const part = richText([{ type: 'paragraph', props: {}, content: [{ text: 'press ', props: {} }, { text: 'here', props: { link: { url: 'https://a.example/' } } }] }]);
  const sheet = { cells: { A1: 'all', A2: part, A3: { formula: 'HYPERLINK("b")', value: 'b' }, A4: 'none' }, links: ['A1', 'A2'].map((range) => ({ range, link: { url: 'https://a.example/' } })) };
  const blue = (dialect?: 'opendocument') => leaves(paintCells(workbookOf(sheet, { ...(dialect && { dialect }) }), 0, parseRange('A1:A4')!, environment, PAPER))
    .flatMap((item) => (item.type === 'text' && JSON.stringify(item.fill) === JSON.stringify(BLUE) ? [item.text] : []));
  expect(blue('opendocument')).toEqual(['all', 'here', 'b']);
  expect(blue()).toEqual([]);
});

test('letters neither move closer nor join in Excel, in one line or in several; in an OpenDocument they do both', () => {
  const cells = { A1: 'Ta fi', A2: { value: 'Ta fi', format: { align: { wrap: true } } } };
  const features = (rest: Partial<Workbook> = {}) => leaves(paintCells(workbookOf({ cells }, rest), 0, parseRange('A1:A2')!, environment, PAPER))
    .flatMap((item) => (item.type === 'text' ? [item.features] : []));
  expect(features()).toEqual(features().map(() => ['-kern', '-liga', '-clig']));
  expect(features({ dialect: 'opendocument' }).every((list) => list?.join() === 'liga')).toBe(true);
});
