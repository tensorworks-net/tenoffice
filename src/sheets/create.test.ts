import { expect, test } from 'vitest';
import { richText } from '../core/text/text.ts';
import { createWorkbook, NORMAL_STYLE, sheetName, type NewSheet } from './create.ts';
import { read, write } from './files.ts';

const sheetOf = (sheet: Omit<NewSheet, 'name'>) => createWorkbook({ sheets: [{ name: 'My data', ...sheet }] }).sheets[0]!;
const items = { table: 'Items', columns: ['Item', { name: 'Unit price', total: 'sum' }], rows: [['a', 1], ['b', 2]] } as const;

test('a new workbook has a sheet', () => {
  expect(createWorkbook().sheets.map(({ id, name }) => [id, name])).toEqual([['1', 'Sheet1']]);
});

test('a sheet’s name has no signs that Excel forbids, is not too long and not there yet', () => {
  expect(sheetName('a/b:c')).toBe('a b c');
  expect(sheetName('x'.repeat(40))).toHaveLength(31);
  expect(sheetName('data', ['Data', 'data (2)'])).toBe('data (3)');
  expect(sheetName('x'.repeat(31), ['x'.repeat(31)])).toBe(`${'x'.repeat(27)} (2)`);
  expect(sheetName("''")).toBe('Sheet');
  const names = ['Sales', ' Sales', 'Sales ', ' ', " X 'Q1' "];
  expect(createWorkbook({ sheets: names.map((name) => ({ name })) }).sheets.map(({ name }) => name)).toEqual(names);
  expect(() => createWorkbook({ sheets: [{ name: 'a' }, { name: 'A' }] })).toThrow("cannot be called 'A'");
});

test('cells can be placed anywhere, alone, as rows and as tables', () => {
  const { grid, tables } = sheetOf({ rows: [['first']], cells: { D2: 'alone', D4: [[1, 2], [3]], G1: items } });
  expect([grid.cell(0, 0), grid.cell(1, 3), grid.cell(4, 3), grid.cell(1, 6)].map((cell) => cell?.value)).toEqual([
    'first', 'alone', 3, 'a',
  ]);
  expect(tables).toMatchObject([{ id: '1', range: 'G1:H4' }]);
});

test('Excel’s own styles come along when they are named, and others have to be there', () => {
  expect(
    Object.keys(createWorkbook({ sheets: [{ name: 'a', rows: [[{ value: 1, format: { style: 'Good' } }]] }] }).styles),
  ).toEqual(['Normal', 'Good']);
  expect(() => sheetOf({ rows: [[{ value: 1, format: { style: 'Mine' } }]] })).toThrow("There is no style 'Mine'");
});

test('conditions and validations can be on a column of a table', () => {
  const { conditions, validations } = sheetOf({
    rows: [[], items],
    conditions: [
      { ranges: 'Items[Unit price]', rule: { type: 'unique' } },
      { ranges: 'Items', rule: (row) => ({ type: 'formula', formulas: [`B${row}>1`] }), stop: true },
    ],
    validations: [
      { ranges: 'Items[Item]', list: ['a', 'b, c'] },
      { ranges: 'D1', list: 'Items[Item]', allowBlank: false, error: { title: 'No' } },
    ],
  });
  expect(conditions).toEqual([
    { ranges: 'B3:B4', priority: 1, rule: { type: 'unique' } },
    { ranges: 'A3:B4', priority: 2, rule: { type: 'formula', formulas: ['B3>1'] }, stop: true },
  ]);
  expect(validations).toEqual([
    { ranges: 'A3:A4', type: 'list', formulas: ['"a,""b, c"""'], allowBlank: true, error: { show: true } },
    { ranges: 'D1', type: 'list', formulas: ["'My data'!$A$3:$A$4"], error: { show: true, title: 'No' } },
  ]);
});

test('names for cells and values, and what is printed', () => {
  const { names } = createWorkbook({
    sheets: [{ name: 'My data', rows: [[{ value: 5, name: 'Rate' }], items], printArea: 'A1:B4', printTitles: '1:2' }],
    names: { Prices: 'Items[Unit price]', Tax: '=0.2', First: 'B3' },
  });
  expect(names).toEqual([
    { name: 'Rate', formula: "'My data'!$A$1" },
    { name: 'Prices', formula: 'Items[Unit price]' },
    { name: 'Tax', formula: '0.2' },
    { name: 'First', formula: "'My data'!$B$3" },
    { name: '_xlnm.Print_Area', sheet: '1', formula: "'My data'!$A$1:$B$4" },
    { name: '_xlnm.Print_Titles', sheet: '1', formula: "'My data'!$1:$2" },
  ]);
  expect(() => createWorkbook({ names: { A1: '5' } })).toThrow("'A1' cannot be a name");
});

test('a chart takes names and numbers from its cells, also from columns that are apart', () => {
  const { drawings } = sheetOf({
    rows: [
      ['Month', 'Cost', 'Income'],
      ['Jan', 3, 5],
      ['Feb', { formula: 'B2+1' }, 6],
    ],
    charts: [{ kind: 'column', data: 'A1:A3,C1:C3', at: 'E2:H9', title: 'Income' }],
  });
  expect(drawings).toMatchObject([
    {
      anchor: { from: { cell: 'E2' }, to: { cell: 'I10' } },
      drawing: {
        type: 'chart',
        chart: {
          series: [
            {
              name: { formula: "'My data'!$C$1", values: ['Income'] },
              categories: { formula: "'My data'!$A$2:$A$3", values: ['Jan', 'Feb'] },
              values: { values: [5, 6] },
            },
          ],
        },
      },
    },
  ]);
});

test('pages have names of paper and a header for all', () => {
  expect(sheetOf({ page: { paper: 'A4', header: '&LLeft', margins: { left: 36 } } }).page).toEqual({
    paper: 9,
    margins: { left: 36, right: 50.4, top: 54, bottom: 54, header: 21.6, footer: 21.6 },
    headerFooter: { oddHeader: '&LLeft' },
  });
});

test('sheets and tables of other workbooks get ids of their own', () => {
  const one = (name: string) =>
    createWorkbook({ sheets: [{ name, rows: [{ table: `Of${name}`, columns: ['x'], rows: [[1]] }] }] }).sheets[0]!;
  const { sheets } = createWorkbook({
    sheets: [{ name: 'New', rows: [{ table: 'N', columns: ['x'], rows: [[1]] }] }, one('A'), one('B')],
  });
  expect(sheets.map(({ id, tables }) => [id, tables![0]!.id])).toEqual([['2', '2'], ['1', '1'], ['3', '3']]);
});

test('what Excel would have to repair is refused', () => {
  const table = (name: string) => ({ table: name, columns: ['a', 'b'], rows: [[1, 2]] });
  const twice = [{ name: 'A', rows: [table('T')] }, { name: 'B', rows: [table('t')] }];
  expect(() => createWorkbook({ sheets: twice })).toThrow("There are two tables 't'");
  const refused = (cells: NewSheet['cells']) => expect(() => createWorkbook({ sheets: [{ name: 'A', cells: cells! }] }));
  refused({ A1: table('T'), B1: table('U') }).toThrow("On sheet 'A' A1:B2 and B1:C2 lie over each other");
  refused({ A1: { value: 1, span: 3, rowSpan: 2 }, B2: { value: 2, span: 2 } }).toThrow('A1:C2 and B2:C2');
  refused({ A1: table('T'), A2: { value: 1, span: 2 } }).toThrow('lie over each other');
  refused({ XFD1: { value: 1, span: 2 } }).toThrow('no more than 16384 columns');
  refused({ A1048576: table('T') }).toThrow('no more than 1048576 rows');
});

test('notes that are given keep their ids, new ones get others', () => {
  const comments = [{ id: '1', cell: 'B1', text: richText('old') }];
  const { sheets } = createWorkbook({ sheets: [{ name: 'A', rows: [[{ value: 1, note: 'new' }]], comments }] });
  expect(sheets[0]!.comments!.map(({ id, cell }) => [id, cell])).toEqual([['1', 'B1'], ['2', 'A1']]);
});

test('a chart has numbers for its values, whatever is in the cells', () => {
  const rows = [['', 'Sales'], ['a', 'none'], ['b', { value: { error: '#N/A' } }], ['c', { value: { error: '#DIV/0!' } }], ['d', 4]] as const;
  const { drawings } = sheetOf({ rows, charts: [{ kind: 'line', data: 'A1:B5', at: 'D1' }] }), { drawing } = drawings![0]!;
  expect(drawing.type === 'chart' && drawing.chart.series[0]!.values!.values).toEqual([0, '#N/A', 0, 4]);
});

test('what is made beside given drawings and pivot tables gets ids of its own', () => {
  const rows = [['A', 'B'], ['x', 1]], cache = { fields: [{ name: 'Q' }] };
  const chart = { kind: 'pie', data: 'A1:B2', at: 'D1' } as const;
  const { drawings } = sheetOf({ rows, charts: [chart, chart] }), third = drawings![1]!;
  expect(third.drawing.id).toBe('3');
  expect(sheetOf({ rows, drawings: [third], charts: [chart, chart] }).drawings!.map(({ drawing }) => drawing.id)).toEqual(['3', '2', '4']);
  const { pivotCaches } = createWorkbook({
    pivotCaches: { 2: cache }, sheets: [{ name: 'One', rows, pivots: [{ at: 'D9', source: 'A1:B2', rows: ['A'], values: ['B'] }] }],
  });
  expect(Object.keys(pivotCaches!)).toEqual(['1', '2']);
  expect(pivotCaches![2]).toBe(cache);
});

test('rows in a workbook with larger letters are as high as those', async () => {
  const styles = { Normal: { ...NORMAL_STYLE, format: { font: { ...NORMAL_STYLE.format.font, size: 20 } } } };
  const book = createWorkbook({ styles, sheets: [{ name: 'A', rows: [['a'], { cells: ['b'], level: 1 }] }] });
  expect((await read(await write(book))).sheets[0]!.defaults).toEqual({ rowHeight: 26 });
});
