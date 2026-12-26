import { describe, expect, test } from 'vitest';
import type { Cell, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { fill, fillExtent, fillSeries, fillTo, type FillOptions, type Side } from './fill.ts';
import { filterColumn } from './filter.ts';
import { continued } from './series.ts';
import type { SheetCommand } from './selection.ts';
import { after, at, cellsOf, sheet, workbook, type Cells } from './testing.ts';

const date = (value: number): Cell => ({ value, format: { number: 'm/d/yyyy' } });
// What a column gets when the cells from A1 on are filled down, as values.
const goesOn = (values: readonly (string | number | Cell | null)[], count: number, options: FillOptions = {}) => {
  const cells: Record<string, Cells[string]> = {};
  values.forEach((value, i) => { if (value !== null) cells[`A${i + 1}`] = value; });
  const book = workbook([sheet('S', cells)]);
  const to = parseRange(`A1:A${values.length + count}`)!;
  const result = cellsOf(after(book, fillTo(book, at(`A1:A${values.length}`), to, options)).sheets[0]!);
  return Array.from({ length: count }, (_, i) => {
    const cell = result[`A${values.length + i + 1}`];
    return typeof cell === 'object' && cell !== null && 'value' in cell ? cell.value : cell;
  });
};

test.each<[string, (string | number | Cell | null)[], unknown[]]>([
  ['a number is copied', [5], [5, 5]], ['two numbers go on', [1, 3], [5, 7]], ['decimals stay clean', [0.1, 0.2], [0.3, 0.4]], [
    'others follow their line', [1, 2, 4], [5.33333333333333, 6.83333333333333],
  ],
  ['a day', [date(45322)], [45323, 45324]], ['a week', [date(45292), date(45299)], [45306, 45313]], [
    'the ends of months', [date(45322), date(45351)], [45382, 45412],
  ],
  ['hours', [{ value: 0.25, format: { number: 'h:mm' } }], [0.291666666666667, 0.333333333333333]],
  ['days of the week', ['Fri'], ['Sat', 'Sun', 'Mon']], ['in the same letters', ['JANUARY'], ['FEBRUARY']], [
    'every other month', ['Jan', 'Mar'], ['May', 'Jul'],
  ],
  ['a number behind text', ['Item 9'], ['Item 10', 'Item 11']], ['with zeros', ['A009'], ['A010']],
  ['before text', ['1st', '2nd'], ['3rd', '4th']], ['quarters', ['Q3'], ['Q4', 'Q1']],
  ['text', ['x', 'y'], ['x', 'y', 'x']], ['each kind for itself', [1, 2, 'a'], [3, 4, 'a', 5]], ['gaps', [1, null], [1, undefined]],
])('%s', (_, values, result) => expect(goesOn(values, result.length)).toEqual(result));

test('ways to fill', () => {
  expect(goesOn([1, 2], 2, { how: 'copy' })).toEqual([1, 2]);
  expect(goesOn([5], 2, { how: 'series' })).toEqual([6, 7]);
  expect(goesOn([date(45322)], 2, { how: 'months' })).toEqual([45351, 45382]);
  expect(goesOn([date(45296)], 2, { how: 'weekdays' })).toEqual([45299, 45300]);
  expect(goesOn(['low'], 2, { lists: [['Low', 'Middle', 'High']] })).toEqual(['middle', 'high']);
});

test('backwards', () => {
  expect([-1, -2].map(continued([{ value: 1 }, { value: 3 }]))).toEqual([-1, -3]);
  const book = workbook([sheet('S', { A3: 3, A4: 4, B3: '=A3' })]);
  expect(cellsOf(after(book, fillTo(book, at('A3:B4'), parseRange('A1:B4')!)).sheets[0]!)).toEqual({
    A1: 1, A2: 2, A3: 3, A4: 4, B1: '=A1', B3: '=A3',
  });
});

describe('the handle', () => {
  const bold = { font: { bold: true } };
  const book = workbook([sheet(
    'S', { A1: { value: 1, format: bold }, B1: '=A1+$D$1', A2: 9 },
    { conditions: [{ ranges: 'A1', priority: 1, rule: { type: 'duplicates' } }], merges: ['F1:F2'] },
  )]);
  const cells = (edited: Workbook) => cellsOf(edited.sheets[0]!);

  test('takes formulas, formats and conditions along', () => {
    const edit = fillTo(book, at('A1:B1'), parseRange('A1:B3')!), result = after(book, edit);
    expect(cells(result)).toMatchObject({ A3: { value: 1, format: bold }, B2: '=A2+$D$1', B3: '=A3+$D$1' });
    expect(result.sheets[0]!.conditions![0]!.ranges).toBe('A1:A3');
    expect(edit.selection).toEqual(at('A1:B3'));
  });
  test('only formats, or only contents', () => {
    expect(cells(after(book, fillTo(book, at('A1'), parseRange('A1:A2')!, { only: 'formats' })))['A2']).toEqual({ value: 9, format: bold });
    expect(cells(after(book, fillTo(book, at('A1'), parseRange('A1:A2')!, { only: 'contents' })))['A2']).toBe(1);
  });
  test('repeats merges only as a whole', () => {
    expect(after(book, fillTo(book, at('F1:F2'), parseRange('F1:F5')!)).sheets[0]!.merges).toEqual(['F1:F2', 'F3:F4']);
  });
  test('back into the selection clears', () => {
    expect(cells(after(book, fillTo(book, at('A1:B2'), parseRange('A1:B1')!)))).not.toHaveProperty('A2');
  });
  test('to the right', () => {
    expect(cells(after(book, fillTo(book, at('B1'), parseRange('B1:D1')!)))).toMatchObject({ C1: '=B1+$D$1', D1: '=C1+$D$1' });
  });
  test('a double click fills as far as the column beside goes', () => {
    const list = workbook([sheet('S', { A1: 1, A2: 2, A3: 3, B1: 'x' })]);
    expect(fillExtent(list, at('B1'))).toEqual(parseRange('B1:B3'));
    expect(fillExtent(list, at('D1'))).toBeUndefined();
  });
});

test('whole rows leave the heights alone', () => {
  const grid = sheet('S', { A1: 1 }).grid.edited({ rows: { height: 40 }, at: 0, count: 1 }), tall = workbook([{ ...sheet('S'), grid }]);
  const result = after(tall, fill(tall, at('1:2'), 'down')).sheets[0]!;
  expect(cellsOf(result)).toEqual({ A1: 1, A2: 1 });
  expect(result.grid.row(1)?.height).toBeUndefined();
});

test('down, right and up from the edge of a selection', () => {
  const book = workbook([sheet('S', { A1: '=B1', A3: 'z' })]);
  expect(cellsOf(after(book, fill(book, at('A1:A3'))).sheets[0]!)).toEqual({ A1: '=B1', A2: '=B2', A3: '=B3' });
  expect(cellsOf(after(book, fill(book, at('A2'))).sheets[0]!)['A2']).toBe('=B2');
  expect(cellsOf(after(book, fill(book, at('A1:B1'), 'right')).sheets[0]!)['B1']).toBe('=C1');
  expect(cellsOf(after(book, fill(book, at('A2:A3'), 'up')).sheets[0]!)['A2']).toBe('z');
});

test('what a filter hides is left alone', () => {
  const list = workbook([sheet('S', { A1: 'n', B1: 'm', A2: 1, B2: 'x', A3: 2, B3: 'y', A4: 3, A5: 4, B5: 'z' }, {
    filter: { range: 'A1:B5' },
  })]);
  const book = after(list, filterColumn(list, at('A1'), 0, { type: 'values', values: ['1', '3', '4'] }));
  const filled = (ranges: string, side: Side, active?: string): Record<string, unknown> =>
    cellsOf(after(book, fill(book, at(ranges, active), side)).sheets[0]!);
  expect(filled('A2:B5', 'right')).toMatchObject({ B2: 1, B3: 'y', B4: 3, B5: 4 });
  expect(filled('A2:A5', 'down')).toMatchObject({ A2: 1, A3: 2, A4: 1, A5: 1 });
  expect(filled('B4', 'down')).toMatchObject({ B3: 'y', B4: 'x' });
  expect(filled('A3:A5', 'down')).toMatchObject({ A3: 2, A4: 3, A5: 3 }); // from the first that is seen
  expect(filled('A2:A3', 'up')).toMatchObject({ A2: 1, A3: 2 });
  expect(filled('B2', 'up')).not.toHaveProperty('B2'); // B4 is the next that is seen
  expect(filled('B:B', 'right', 'B1')).toMatchObject({ B1: 'n', B2: 1, B3: 'y', B4: 3, B5: 4 });
  expect(filled('C:C', 'right', 'C1')).toMatchObject({ C1: 'm', C2: 'x', C5: 'z' });
  expect(filled('A:A', 'up', 'A1')).toEqual({ A3: 2, B1: 'm', B2: 'x', B3: 'y', B5: 'z' });
});
test('series by a rule', () => {
  const book = workbook([sheet('S', { A1: 2, B1: date(45322) })]);
  const values = (edit: ReturnType<typeof fillSeries>) =>
    Object.values(cellsOf(after(book, edit).sheets[0]!)).map((cell) => (cell as Cell).value ?? cell);
  expect(values(fillSeries(book, at('A1:A5'), { type: 'growth', step: 3, stop: 60 }))).toEqual([2, 45322, 6, 18, 54]);
  expect(values(fillSeries(book, at('B1:B3'), { type: 'months' }))).toEqual([2, 45322, 45351, 45382]);
  expect(values(fillSeries(book, at('A1:A3'), { type: 'linear', step: -0.1 }))).toEqual([2, 45322, 1.9, 1.8]);
  const column = workbook([sheet('S', { A1: 1, B3: 'used' })]), whole = at('A:A', 'A1');
  expect(cellsOf(after(column, fillSeries(column, whole, { type: 'linear' })).sheets[0]!)).toEqual({ A1: 1, A2: 2, A3: 3, B3: 'used' });
  expect(cellsOf(after(column, fillSeries(column, whole, { type: 'linear', stop: 4 })).sheets[0]!)).toMatchObject({ A3: 3, A4: 4 });
  expect(cellsOf(after(column, fill(column, whole)).sheets[0]!)).toEqual({ A1: 1, A2: 1, A3: 1, B3: 'used' });
  const merged = workbook([sheet('S', { A1: 1 }, { merges: ['A2:A3'] })]);
  expect(cellsOf(after(merged, fillSeries(merged, at('A1:A4'), { type: 'linear' })).sheets[0]!)).toEqual({ A1: 1, A2: 2, A4: 4 });
});

test('a column but for its last row is filled like a whole one, as far as the sheet is used', () => {
  const book = workbook([sheet('S', { A4: 'end', B1: 5, B1048576: 'last' })]), few = workbook([sheet('S', { A4: 'end', B1: 5 })]), all = at('B1:B1048575');
  const cells = (book: Workbook, command: SheetCommand): unknown => cellsOf(after(book, command).sheets[0]!);
  expect(cells(few, fill(few, all))).toEqual({ A4: 'end', B1: 5, B2: 5, B3: 5, B4: 5 });
  expect(cells(few, fill(few, all, 'up'))).toEqual({ A4: 'end' }); // the first blank one goes upwards
  expect(fillTo(few, all, parseRange('B1:B1048576')!).ops).toEqual([]);
  expect(cells(few, fillTo(few, all, parseRange('B1:C1048575')!))).toEqual({ A4: 'end', B1: 5, C1: 5 });
  expect(cells(book, fillTo(book, all, parseRange('B1')!))).toEqual({ A4: 'end', B1: 5, B1048576: 'last' });
});
