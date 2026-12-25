import { expect, test } from 'vitest';
import { SheetComposer, dateNumber, type RowContent } from './content.ts';
import type { Cell } from './model.ts';
import { cellName } from './refs.ts';

function cellsOf(
  rows: readonly RowContent[],
  columns: Parameters<SheetComposer['columns']>[0] = [],
): { readonly cells: Record<string, Cell>; readonly sheet: SheetComposer } {
  const sheet = new SheetComposer();
  sheet.columns(columns);
  sheet.rows(rows);
  return {
    sheet,
    cells: Object.fromEntries([...sheet.grid.build().cells()].map(([row, column, cell]) => [cellName(row, column), cell])),
  };
}

test('values stand one after the other, with gaps for what is missing, and text stays text', () => {
  expect(cellsOf([[1, null, 'two'], [], ['=1+1', true]]).cells).toEqual({
    A1: { value: 1 },
    C1: { value: 'two' },
    A3: { value: '=1+1' },
    B3: { value: true },
  });
});

test('formulas may begin with =, and can be made from the number of their row', () => {
  expect(cellsOf([[{ formula: '=SUM(B1:C1)' }], [{ formula: (row) => `B${row}*2` }]]).cells).toEqual({
    A1: { formula: 'SUM(B1:C1)' },
    A2: { formula: 'B2*2' },
  });
});

test('a formula that gives a list spills', () => {
  expect(cellsOf([[{ formula: 'SORT(B1:B9)' }, { formula: 'SUM(SORT(B1:B9))' }]]).cells).toEqual({
    A1: { formula: 'SORT(B1:B9)', dynamic: true, array: 'A1' },
    B1: { formula: 'SUM(SORT(B1:B9))' },
  });
});

test('formats that say nothing are none', () => {
  const sheet = new SheetComposer();
  sheet.columns([{ width: 9, format: {} }]);
  sheet.rows([[{ value: 1, format: { font: {} } }]]);
  const grid = sheet.grid.build();
  expect([grid.column(0), grid.cell(0, 0)]).toEqual([{ width: 9, custom: true }, { value: 1 }]);
});

test('dates are numbers with a format, unless a format is there', () => {
  const { cells } = cellsOf(
    [[{ date: '2027-02-26' }, { date: '2027-02-26T06:00' }, { time: '18:00' }, new Date(2027, 1, 26)]],
    [null, null, null, { format: { number: 'yyyy' } }],
  );
  expect(cells).toEqual({
    A1: { value: 46444, format: { number: 'm/d/yyyy' } },
    B1: { value: 46444.25, format: { number: 'm/d/yyyy h:mm' } },
    C1: { value: 0.75, format: { number: 'h:mm' } },
    D1: { value: 46444, format: { number: 'yyyy' } },
  });
  expect(dateNumber('2027-02-26', true)).toBe(46444 - 1462);
  expect(() => dateNumber('26.2.2027')).toThrow('is no date');
  for (const wrong of ['2027-02-29', '2027-13-01', '2027-00-10', '09:75', '2027-02-01T25:00'])
    expect(() => dateNumber(wrong)).toThrow(`There is no '${wrong}'`);
});

test('a cell looks as its column, its row and itself say, the last first', () => {
  const { cells } = cellsOf(
    [{ cells: [1, { value: 2, format: { number: '0.0' } }, null], format: { font: { bold: true } } }],
    [{ count: 2, format: { number: '0', align: { indent: 1 } } }],
  );
  expect(cells).toEqual({
    A1: { value: 1, format: { number: '0', align: { indent: 1 }, font: { bold: true } } },
    B1: { value: 2, format: { number: '0.0', align: { indent: 1 }, font: { bold: true } } },
    C1: { format: { font: { bold: true } } },
  });
});

test('numbers that are none become errors', () => {
  expect(cellsOf([[NaN, Infinity]]).cells).toEqual({ A1: { value: { error: '#NUM!' } }, B1: { value: { error: '#DIV/0!' } } });
});

test('a merged cell pushes the next one on, and gives the others its look', () => {
  const { cells, sheet } = cellsOf([[{ value: 'a', span: 2, format: { font: { bold: true } } }, 'b']]);
  expect(cells).toEqual({
    A1: { value: 'a', format: { font: { bold: true } } },
    B1: { format: { font: { bold: true } } },
    C1: { value: 'b' },
  });
  expect(sheet.merges).toEqual(['A1:B1']);
});

test('links, notes and names belong to their cells', () => {
  const { cells, sheet } = cellsOf([
    [
      { value: 'site', link: 'https://example.com', note: 'New', name: 'Site' },
      { value: 'there', link: '#Data!A1' },
    ],
  ]);
  expect(cells['A1']).toEqual({ value: 'site', format: { style: 'Hyperlink' } });
  expect(sheet.links).toEqual([
    { range: 'A1', link: { url: 'https://example.com' } },
    { range: 'B1', link: { anchor: 'Data!A1' } },
  ]);
  expect(sheet.comments).toMatchObject([{ cell: 'A1' }]);
  expect(sheet.names).toEqual([{ name: 'Site', row: 0, column: 0 }]);
});

test('a table has a header, calculated columns and totals', () => {
  const { cells, sheet } = cellsOf([
    [],
    {
      table: 'Items',
      columns: [{ name: 'Item', total: { label: 'All' } }, 'Price', { name: 'Double', formula: '=B3*2', total: 'sum' }],
      rows: [
        ['a', 1],
        ['b', 2, 5],
        ['c', 3, null],
      ],
    },
    ['below'],
  ]);
  expect(Object.fromEntries(Object.entries(cells).map(([at, { formula, value }]) => [at, formula ?? value]))).toEqual({
    A2: 'Item', B2: 'Price', C2: 'Double', A3: 'a', B3: 1, C3: 'B3*2', A4: 'b', B4: 2, C4: 5, A5: 'c', B5: 3, C5: 'B5*2',
    A6: 'All', C6: 'SUBTOTAL(109,Items[Double])', A7: 'below',
  });
  expect(sheet.tables).toEqual([
    {
      name: 'Items', range: 'A2:C6', totals: true,
      filter: { range: 'A2:C5' },
      style: { name: 'TableStyleMedium2', rowStripes: true },
      columns: [
        { name: 'Item', totalsLabel: 'All' },
        { name: 'Price' },
        { name: 'Double', formula: 'B3*2', totalsFunction: 'sum' },
      ],
    },
  ]);
});

test('a table needs a name and columns that can be told apart', () => {
  expect(() => cellsOf([{ table: 'A1', columns: ['x'], rows: [] }])).toThrow("A table cannot be called 'A1'");
  expect(() => cellsOf([{ table: 'T', columns: ['x', 'X'], rows: [] }])).toThrow('each its own');
  expect(() => cellsOf([{ table: 'T', columns: ['x'], rows: [[1, 2]] }])).toThrow('has 2 cells, for 1 columns');
});
