import { describe, expect, test } from 'vitest';
import { BUILT_IN_STYLES } from '../built-in.ts';
import { formatAt, formatOf } from '../format.ts';
import type { CellBorder, CellFormat, Workbook } from '../model.ts';
import { parseCell } from '../refs.ts';
import { allBorders, outline, setBorders } from './borders.ts';
import { applyStyle, changeDecimals, commonFormat, formatCells, resizeText, toggleText, withDecimals } from './formats.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const bold: CellFormat = { font: { bold: true } }, italic: CellFormat = { font: { italic: true } };
const both: CellFormat = { font: { bold: true, italic: true } };
const looks = (book: Workbook, ...cells: string[]) => cells.map((name) => {
  const { row, column } = parseCell(name)!, format = formatOf(book.sheets[0]!, row, column);
  return format?.style === 'Normal' ? undefined : format;
});
const thin: CellBorder = { style: 'thin' };

test('cells keep what a change does not mention', () => {
  const book = workbook([sheet('S', { A1: { value: 1, format: italic } })]);
  const result = after(book, formatCells(book, at('A1:A2'), { font: { bold: true } }));
  expect(cellsOf(result.sheets[0]!)).toEqual({ A1: { value: 1, format: both }, A2: { format: bold } });
  expect(cellsOf(after(result, formatCells(result, at('A1:A2'), { font: { bold: null } })).sheets[0]!)).toEqual({
    A1: { value: 1, format: italic },
  });
  expect(formatCells(result, at('A1:A2'), { font: { bold: true } }).ops).toEqual([]);
});

describe('whole columns and rows', () => {
  const book = workbook([sheet('S', { B2: 1 })]), columns = after(book, formatCells(book, at('B:C'), { font: { bold: true } }));

  test('have the format themselves, and so has every cell there is', () => {
    expect([...columns.sheets[0]!.grid.columns()]).toEqual([[1, 2, { format: bold }]]);
    expect(looks(columns, 'A1', 'B1', 'B2', 'C1048576', 'D1')).toEqual([undefined, bold, bold, bold, undefined]);
  });
  test('cross: the cells they share have both, whichever came first', () => {
    const result = after(columns, formatCells(columns, at('3:4'), { font: { italic: true } }));
    expect(looks(result, 'A3', 'B3', 'C4', 'B5', 'B2')).toEqual([italic, both, both, bold, bold]);
    const rows = after(book, formatCells(book, at('3:4'), { font: { italic: true } }));
    const other = after(rows, formatCells(rows, at('B:C'), { font: { bold: true } }));
    expect(looks(other, 'A3', 'B3', 'C4', 'B5', 'B2')).toEqual([italic, both, both, bold, bold]);
  });
  test('from a row on to the end leave the cells above as they are', () => {
    const { ops } = formatCells(columns, at('B3:D1048576'), { font: { italic: true } });
    const result = after(columns, { ops, selection: at('A1') });
    expect(looks(result, 'B1', 'B2', 'B3', 'D2', 'D3', 'C99')).toEqual([bold, bold, both, undefined, italic, both]);
    expect(JSON.stringify(ops).length).toBeLessThan(1000);
  });
  test('all of the sheet: rows with a format change theirs', () => {
    const rows = after(book, formatCells(book, at('3:4'), { font: { italic: true } }));
    const { ops } = formatCells(rows, at('A1:XFD1048576'), { font: { bold: true } });
    expect(ops).toHaveLength(3);
    expect(looks(after(rows, { ops, selection: at('A1') }), 'A1', 'A3', 'B2')).toEqual([bold, both, bold]);
  });
});

test('larger and smaller, as Excel goes', () => {
  const sized = (size: number, direction: 1 | -1) => {
    const book = workbook([sheet('S', { A1: { value: 1, format: { font: { size } } }, A2: 2 })]);
    return looks(after(book, resizeText(book, at('A1:A2'), direction)), 'A1', 'A2');
  };
  expect([sized(11, 1), sized(11, -1), sized(72, 1), sized(90, -1), sized(8, -1)]).toEqual([12, 10, 82, 80, 7].map((size) => Array(2).fill({ font: { size } })));
});

test('bold is on for all if the active cell has none', () => {
  const book = workbook([sheet('S', { A1: { value: 1, format: bold }, A2: 2 })]);
  expect(looks(after(book, toggleText(book, at('A1:A2', 'A2'), 'bold')), 'A1', 'A2')).toEqual([bold, bold]);
  expect(formatAt(book, after(book, toggleText(book, at('A1:A2'), 'bold')).sheets[0]!, 0, 0).font?.bold).toBe(false);
  expect(looks(after(book, toggleText(book, at('A2'), 'underline')), 'A2')).toEqual([{ font: { underline: 'single' } }]);
});

test('a style takes the place of what it says, and leaves the rest', () => {
  const styles = { Normal: { format: {} }, Percent: { format: { number: '0%' }, applies: ['number' as const] } };
  const book = workbook([sheet('S', { A1: { value: 1, format: { ...bold, number: '0.00' } } })], { styles });
  const result = after(book, applyStyle(book, at('A1'), 'Percent'));
  expect(looks(result, 'A1')).toEqual([{ ...bold, style: 'Percent' }]);
  expect(formatAt(result, result.sheets[0]!, 0, 0).number).toBe('0%');
});
test('a style of Excel that the workbook has not comes with it', () => {
  const book = workbook([sheet('S', { A1: 1 })]), result = after(book, applyStyle(book, at('A1'), 'Good'));
  expect(result.styles['Good']).toEqual(BUILT_IN_STYLES['Good']);
  expect(formatAt(result, result.sheets[0]!, 0, 0).fill).toEqual(BUILT_IN_STYLES['Good']!.format.fill);
  expect(applyStyle(result, at('A1'), 'Good').ops).toEqual([]);
});

test.each([
  ['0', 1, '0.0'], ['#,##0.00', 1, '#,##0.000'], ['#,##0.00', -1, '#,##0.0'], ['0.0', -1, '0'], ['0', -1, '0'], ['0.00%', -1, '0.0%'], [
    '0.00E+00', 1, '0.000E+00',
  ],
  ['_($* #,##0_);_($* (#,##0);_("-"_)', 1, '_($* #,##0.0_);_($* (#,##0.0);_("-"_)'], ['m/d/yyyy', 1, 'm/d/yyyy'], ['# ?/?', 1, '# ?/?'], [
    '"0.0" 0', 1, '"0.0" 0.0',
  ],
])('%s with %i more decimals is %s', (code, by, result) => expect(withDecimals(code, by)).toBe(result));

test('decimals of General begin with those to be seen', () => {
  const book = workbook([sheet('S', { A1: 1.25 })]);
  expect(looks(after(book, changeDecimals(book, at('A1'), 1)), 'A1')).toEqual([{ number: '0.000' }]);
  expect(looks(after(book, changeDecimals(book, at('A1'), -1)), 'A1')).toEqual([{ number: '0.0' }]);
});

test('what selected cells have in common', () => {
  const book = workbook([sheet('S', { A1: { value: 1, format: both }, A2: { value: 1, format: bold } })]);
  expect(commonFormat(book, at('A1:A2'))).toEqual(bold);
  expect(commonFormat(book, at('A1:A3'))).toEqual({});
});

describe('borders', () => {
  test('around and inside', () => {
    const book = workbook([sheet('S')]);
    const result = after(book, setBorders(book, at('B2:C4'), { ...outline({ style: 'thick' }), insideHorizontal: thin }));
    const thick = { style: 'thick' };
    expect(looks(result, 'B2', 'B3', 'C4', 'A1')).toEqual([
      { borders: { top: thick, left: thick, bottom: thin } }, { borders: { top: thin, left: thick, bottom: thin } },
      { borders: { top: thin, right: thick, bottom: thick } }, undefined,
    ]);
  });
  test('the cell beside gives up its line', () => {
    const book = workbook([sheet('S', { A1: { format: { borders: { right: thin, top: thin } } } })]);
    expect(looks(after(book, setBorders(book, at('B1'), { left: null })), 'A1')).toEqual([{ borders: { top: thin } }]);
  });
  test('of whole columns', () => {
    const book = workbook([sheet('S')]), { ops } = setBorders(book, at('B:C'), allBorders(thin));
    expect(ops).toHaveLength(2);
    expect(looks(after(book, { ops, selection: at('A1') }), 'C7')).toEqual([{
      borders: { left: thin, right: thin, top: thin, bottom: thin },
    }]);
  });
  test('diagonals', () => {
    const book = workbook([sheet('S')]);
    expect(looks(after(book, setBorders(book, at('A1'), { diagonalUp: thin })), 'A1')).toEqual([{
      borders: { diagonal: thin, diagonalUp: true },
    }]);
  });
});

test('all columns to the last one, of which a filter hides rows, are few cells, or nothing where they would be too many', () => {
  const hiding = (rows: number): Workbook => {
    const book = workbook([sheet('S', { A1: 'Name', A2: 'x' }, { filter: { range: `A1:A${rows + 1}`, columns: { 0: { type: 'values', values: ['y'] } } } })]);
    return after(book, { ops: [{ path: ['sheets', 0, 'grid'], edit: { rows: { hidden: true }, at: 1, count: rows } }], selection: at('A1') });
  };
  const book = hiding(3), { ops } = formatCells(book, at('B:XFD'), { font: { bold: true } }), result = after(book, { ops, selection: at('A1') });
  expect(looks(result, 'B1', 'XFD1', 'B5', 'XFD1048576')).toEqual([bold, bold, bold, bold]);
  const few = after(book, formatCells(book, at('B:D'), { font: { bold: true } }));
  expect(looks(few, 'B1', 'D1', 'C5', 'B2', 'D4', 'E1')).toEqual([bold, bold, bold, undefined, undefined, undefined]);
  expect(looks(result, 'A1', 'A5', 'A1048576', 'B2', 'XFD4').every((format) => !format?.font?.bold)).toBe(true);
  expect([...result.sheets[0]!.grid.cells()].length).toBeLessThan(70_000); // it was a million: column A, 14 seconds
  expect(formatCells(hiding(1000), at('B:XFD'), { font: { bold: true } }).ops).toEqual([]);
});

test('a column but for its last row is the column and that one cell, not a million cells', () => {
  const book = workbook([sheet('S', { B2: 'x', B1048576: { value: 'last' } })]);
  const result = after(book, formatCells(book, at('B1:C1048575'), { font: { bold: true } }));
  expect(looks(result, 'B1', 'B2', 'C1048575', 'B1048576', 'C1048576', 'A1')).toEqual([bold, bold, bold, undefined, undefined, undefined]);
  expect([...result.sheets[0]!.grid.cells()].length).toBe(3);
  const wide = after(book, formatCells(book, at('B2:XFC3'), { font: { bold: true } }));
  expect(looks(wide, 'B2', 'XFC3', 'A2', 'XFD3', 'B1').map((format) => format?.font?.bold)).toEqual([true, true, undefined, undefined, undefined]);
  expect([...wide.sheets[0]!.grid.cells()].length).toBe(6);
});
