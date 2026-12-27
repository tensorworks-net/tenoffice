import { describe, expect, test, vi } from 'vitest';
import type { Cell, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { fill, fillExtent, fillSeries, fillTo, type FillOptions, type Side } from './fill.ts';
import { filterColumn } from './filter.ts';
import { continued, later } from './series.ts';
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
  test('empty ranges need no cell-by-cell fill even when another column reaches the last row', () => {
    const base = sheet('S', { A1048576: 1 }, { merges: ['A1:A2'] });
    const grid = base.grid.edited({ columns: { format: bold }, at: 0, count: 1 });
    const sparse = workbook([{ ...base, grid }]), reads = vi.spyOn(grid, 'cell');
    expect(fill(sparse, at('B1:C100'), 'up').ops).toEqual([]);
    expect(reads.mock.calls.length).toBeLessThan(10);
    const across = after(sparse, fill(sparse, at('A4:C4'), 'right'));
    expect(cellsOf(across.sheets[0]!)).toMatchObject({ B4: { format: bold }, C4: { format: bold } });
  });
  test('filling up from a blank row visits only the stored cells and clears their rules', () => { // 880130
    const source = sheet('S', { C3: '=A1', D1048574: { format: bold }, C1048576: 'outside', H1048576: { format: bold } }, {
      merges: ['C5:D5', 'F5:G5'], validations: [{ ranges: 'C3 E3', type: 'whole', formulas: ['1'] }],
    });
    const sparse = workbook([source]), read = source.grid.cell.bind(source.grid);
    let reads = 0;
    vi.spyOn(source.grid, 'cell').mockImplementation((row, column) => {
      if (++reads > 20) throw new Error('Filling a blank column one cell at a time');
      return read(row, column);
    });
    const result = after(sparse, fill(sparse, at('C1:D1048575'), 'up')).sheets[0]!;
    expect(cellsOf(result)).toEqual({ C1048576: 'outside', H1048576: { format: bold } });
    expect(result.merges).toEqual(['F5:G5']);
    expect(result.validations).toEqual([{ ranges: 'E3', type: 'whole', formulas: ['1'] }]);
  });
  test('a blank fill overrides a destination row format even in an empty cell', () => {
    const grid = sheet('S').grid.edited({ rows: { format: bold }, at: 1, count: 1 });
    const styled = workbook([{ ...sheet('S'), grid }]);
    const result = after(styled, fillTo(styled, at('A1'), parseRange('A1:A2')!)).sheets[0]!;
    expect(cellsOf(result)).toEqual({ A2: { format: { style: 'Normal' } } });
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

describe('filling around filtered rows', () => {
  const validations = ['A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'B3'].map((ranges, i) =>
    ({ ranges, type: 'whole' as const, formulas: [String(i + 2)] }));
  const list = workbook([sheet('S', { A1: 'n', B1: 'm', A2: 1, A3: 2, A4: 3, A5: 4, A6: 5, A7: 6, A8: 7, B3: 'kept' }, {
    filter: { range: 'A1:B8' }, validations,
  })]);
  const book = after(list, filterColumn(list, at('A1'), 0, { type: 'values', values: ['1', '3', '4', '6', '7'] }));
  const drag = (from: string, to: string) => fillTo(book, at(from), parseRange(to)!, { how: 'copy' });

  test('a hidden row alone neither gives nor takes cells and validations', () => {
    expect(drag('A2', 'A2:A3').ops).toEqual([]);
    expect(drag('A3', 'A3:A4').ops).toEqual([]);
    expect(drag('A3', 'A3:B3')).toEqual({ ops: [], selection: at('A3') });
    expect(drag('B3', 'A3:B3')).toEqual({ ops: [], selection: at('B3') });
    expect(drag('A3:B3', 'A3')).toEqual({ ops: [], selection: at('A3:B3') });
    expect(fillSeries(book, at('A3:B3'), { type: 'linear' }).ops).toEqual([]);
  });

  test('across a filter, the validations stay in their own rows', () => {
    const result = after(book, drag('A2:A4', 'A2:B4')).sheets[0]!;
    expect(cellsOf(result)).toMatchObject({ B2: 1, B3: 'kept', B4: 3 });
    expect(result.validations).toContainEqual(validations[7]);
    expect(result.validations).toContainEqual({ ...validations[2], ranges: 'A4:B4' });
  });

  test('up or down, the rules repeat with the visible cells even after a gap', () => {
    for (const [from, first, second] of [['A2:A4', '2', '4'], ['A7:A8', '8', '7']] as const) {
      const result = after(book, drag(from, 'A2:A8')).sheets[0]!;
      expect(result.validations).toContainEqual({ ranges: 'A2 A5 A8', type: 'whole', formulas: [first] });
      expect(result.validations).toContainEqual({ ranges: 'A4 A7', type: 'whole', formulas: [second] });
      expect(result.validations).toContainEqual(validations[1]);
      expect(result.validations).toContainEqual(validations[4]);
      expect(cellsOf(result)).toMatchObject({ A5: Number(first) - 1, A6: 5, A7: Number(second) - 1 });
    }
  });
});

describe('an array is filled or cleared as a whole', () => {
  const list = workbook([sheet('S', { A1: 'n', A2: 1, A3: { formula: '{8;9}', array: 'A3:A4', value: 8 }, A4: 9 }, { filter: { range: 'A1:A4' } })]);
  const range = at('A2:A4'), back = (book: Workbook) => fillTo(book, range, parseRange('A2')!);

  test.each(['8', '9'])('a filter shows only the result %s', (result) => {
    const book = after(list, filterColumn(list, at('A1'), 0, { type: 'values', values: ['1', result] }));
    expect(back(book)).toEqual({ ops: [], selection: range });
    expect(fillSeries(book, range, { type: 'linear' })).toEqual({ ops: [], selection: range });
  });

  test('the whole array may be replaced', () => {
    expect(cellsOf(after(list, back(list)).sheets[0]!)).toEqual({ A1: 'n', A2: 1 });
    expect(cellsOf(after(list, fillSeries(list, range, { type: 'linear' })).sheets[0]!)).toEqual({ A1: 'n', A2: 1, A3: 2, A4: 3 });
  });

  test('a series that starts or stops inside the array leaves it alone', () => {
    expect(fillSeries(list, range, { type: 'linear', stop: 2 }).ops).toEqual([]);
    expect(fillSeries(list, at('A3:A4'), { type: 'linear', step: 2 }).ops).toEqual([]);
  });

  test('a series across rows cannot skip part of an array when a row has no number to start with', () => {
    const book = workbook([sheet('S', { A1: 1, B1: { formula: '{8;9}', array: 'B1:B2', value: 8 }, B2: 9 })]);
    expect(fillSeries(book, at('A1:C2'), { type: 'linear', byRow: true }).ops).toEqual([]);
  });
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
test('a growth series from a negative number stops in the direction it moves', () => {
  const book = workbook([sheet('S', { A1: -1, B1: -16 })]);
  const grow = (step: number, stop: number) => cellsOf(after(book, fillSeries(book, at('A1:B6'), { type: 'growth', step, stop })).sheets[0]!);
  expect(grow(2, -8)).toEqual({ A1: -1, A2: -2, A3: -4, A4: -8, B1: -16 });
  expect(grow(0.5, -2)).toEqual({ A1: -1, B1: -16, B2: -8, B3: -4, B4: -2 });
  for (const [step, stop] of [[2, 8], [0.5, 0], [1, -8], [-2, -8]] as const) expect(grow(step, stop)).toEqual({ A1: -1, B1: -16 });
});

test('a growth series continues with Excel errors after the last finite value', () => {
  const book = workbook([sheet('S', { A1: 1976, A2: 0 })]);
  const result = after(book, fillSeries(book, at('A1:ANZ2'), { type: 'growth' })).sheets[0]!.grid;
  expect(result.cell(0, 1013)?.value).toBeGreaterThan(1e308);
  expect(result.cell(0, 1014)?.value).toEqual({ error: '#NUM!' });
  expect(result.cell(1, 1023)?.value).toBe(0);
  expect(result.cell(1, 1024)?.value).toEqual({ error: '#NUM!' });
  expect(goesOn([1e308, 1.5e308], 1)).toEqual([{ error: '#NUM!' }]);
});

test('weekday series skip whole weeks, also backwards from a weekend', () => {
  const saturday = 45297.25;
  expect(later(saturday, 5, 'weekdays')).toBe(saturday + 6);
  expect(later(saturday, -5, 'weekdays')).toBe(saturday - 5);
  expect(later(saturday, 1_000_001, 'weekdays')).toBe(saturday + 1_400_002);
  expect(later(saturday, -1_000_001, 'weekdays')).toBe(saturday - 1_400_001);
  expect(later(saturday, 1e306, 'weekdays') / 1e306).toBeCloseTo(1.4);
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

test('a format at the bottom of another column does not extend a nearly whole column fill', () => {
  const mark = { format: { style: 'Normal' } };
  const source = sheet('S', { I2: 'n', J2: 2, A4: 'last value', I6: mark, D1048576: mark });
  const book = workbook([source]), read = source.grid.cell.bind(source.grid);
  let reads = 0;
  vi.spyOn(source.grid, 'cell').mockImplementation((row, column) => {
    if (++reads > 100) throw new Error('Filling past the last relevant row');
    return read(row, column);
  });
  const result = after(book, fill(book, at('I2:J1048575'))).sheets[0]!.grid;
  expect(result.cell(5, 8)?.value).toBe('n');
  expect(result.cell(5, 9)?.value).toBe(2);
  expect(result.cell(6, 8)).toBeUndefined();
  expect(result.cell(1_048_575, 3)).toEqual(mark);
});

test('a fill clipped to just its source leaves it alone, while an explicit fill reaches the selected row', () => {
  const source = sheet('S', { A1: 8, A2: 3, B1048576: { format: { font: { bold: true } } } });
  const book = workbook([source]), scan = vi.spyOn(source.grid, 'scan');
  const result = after(book, fill(book, at('A2:A20'))).sheets[0]!.grid;
  expect(result.cell(19, 0)?.value).toBe(3);
  expect(result.cell(20, 0)).toBeUndefined();
  expect(scan).not.toHaveBeenCalled();
  expect(fill(book, at('A2:A1048575')).ops).toEqual([]);
  expect(after(book, fill(book, at('A2'))).sheets[0]!.grid.cell(1, 0)?.value).toBe(8);
});

test('a value or formula in the last row of another column extends the fill across filtered gaps', () => {
  for (const last of [0, '=A1']) {
    const source = sheet('S', { A1: 'header', A2: 3, B1048576: last }, {
      filter: { range: 'A1:A1048575', columns: { 0: { type: 'values', values: ['3'] } } },
    });
    const grid = source.grid.edited({ rows: { hidden: true }, at: 2, count: 1_048_572 });
    const book = workbook([{ ...source, grid }]);
    const result = after(book, fill(book, at('A2:A1048575'))).sheets[0]!.grid;
    expect(result.cell(2, 0)).toBeUndefined();
    expect(result.cell(1_048_574, 0)?.value).toBe(3);
  }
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
