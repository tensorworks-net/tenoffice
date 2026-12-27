import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { createWorkbook } from '../create.ts';
import { select } from '../edit/selection.ts';
import { deleteCells, insertLines } from '../edit/structure.ts';
import { enterValue } from '../edit/enter.ts';
import { Calculation } from '../formula/calculation.ts';
import { environment } from '../layout/testing.ts';
import type { Workbook } from '../model.ts';
import { parseRange, rangeName } from '../refs.ts';
import type { NewPivot } from './create.ts';
import { changePivot, createPivot, pivotAt, refreshPivot, type PivotCommand } from './edit.ts';

const ROWS = [
  ['North', 'Tea', '2026-01-10', 10, 1], ['South', 'Tea', '2026-01-20', 20, 2], ['North', 'Coffee', '2026-02-05', 30, 3],
  ['South', 'Coffee', '2027-02-11', 40, 4], ['North', 'Tea', '2027-03-01', 50, 5],
] as const;
const data = createWorkbook({
  sheets: [
    { name: 'Pivot' },
    {
      name: 'Data',
      rows: [
        {
          table: 'Sales',
          columns: ['Region', 'Item', 'Date', 'Price', 'Pieces'],
          rows: ROWS.map(([region, item, date, ...rest]) => [region, item, new Date(`${date}T00:00:00`), ...rest]),
        },
      ],
    },
  ],
});
const at = select(0, 'A5');

const done = (workbook: Workbook, { ops, problem }: PivotCommand): Workbook => {
  expect(problem).toBeUndefined();
  return applyAll(workbook, ops);
};
const made = (wanted: Omit<NewPivot, 'source'>, workbook = data): Workbook =>
  done(workbook, createPivot(workbook, at, { source: 'Sales', ...wanted }));
// What a table shows, with the filters above it.
const cells = ({ sheets }: Workbook): unknown[][] => {
  const { grid, pivots } = sheets[0]!, { top, left, bottom, right } = { ...parseRange(pivots![0]!.range)!, top: grid.used!.top };
  return Array.from({ length: bottom - top + 1 }, (_, row) =>
    Array.from({ length: right - left + 1 }, (_cell, column) => grid.cell(top + row, left + column)?.value ?? ''),
  );
};

test('sums by rows and columns, with grand totals', () => {
  expect(cells(made({ rows: ['Region'], columns: ['Item'], values: ['Price'] }))).toEqual([
    ['Sum of Price', 'Column Labels', '', ''],
    ['Row Labels', 'Coffee', 'Tea', 'Grand Total'],
    ['North', 30, 60, 90],
    ['South', 40, 20, 60],
    ['Grand Total', 70, 80, 150],
  ]);
});

test('texts are counted; several values stand beside each other', () => {
  expect(cells(made({ rows: ['Item'], values: ['Region', { field: 'Price', function: 'average', name: 'Mean' }] }))).toEqual([
    ['Row Labels', 'Count of Region', 'Mean'], ['Coffee', 2, 35], ['Tea', 3, 80 / 3], ['Grand Total', 5, 30],
  ]);
});

test('values in the rows, under each item', () => {
  expect(cells(made({ rows: ['Region', { values: true }], values: ['Price', 'Pieces'] }))).toEqual([
    ['Row Labels', ''],
    ['North', ''],
    ['Sum of Price', 90],
    ['Sum of Pieces', 9],
    ['South', ''],
    ['Sum of Price', 60],
    ['Sum of Pieces', 6],
    ['Total Sum of Price', 150],
    ['Total Sum of Pieces', 15],
  ]);
});

test('dates by years and months', () => {
  expect(cells(made({ rows: [{ field: 'Date', group: ['years', 'months'] }], values: ['Price'] }))).toEqual([
    ['Row Labels', 'Sum of Price'],
    ['2026', 60],
    ['Jan', 30],
    ['Feb', 30],
    ['2027', 90],
    ['Feb', 40],
    ['Mar', 50],
    ['Grand Total', 150],
  ]);
});

test('numbers by steps', () => {
  expect(
    cells(
      made({
        rows: [{ field: 'Price', group: { start: 0, end: 60, step: 20 } }],
        values: [{ field: 'Pieces', function: 'count' }],
      }),
    ),
  ).toEqual([
    ['Row Labels', 'Count of Pieces'],
    ['0-19', 1],
    ['20-39', 2],
    ['40-60', 2],
    ['Grand Total', 5],
  ]);
});

test('tabular, with subtotals below and items repeated', () => {
  const level = { layout: 'tabular', repeat: true } as const;
  expect(
    cells(
      made({
        rows: [
          { field: 'Region', ...level },
          { field: 'Item', ...level },
        ],
        values: ['Price'],
      }),
    ),
  ).toEqual([
    ['Region', 'Item', 'Sum of Price'],
    ['North', 'Coffee', 30],
    ['North', 'Tea', 60],
    ['North Total', '', 90],
    ['South', 'Coffee', 40],
    ['South', 'Tea', 20],
    ['South Total', '', 60],
    ['Grand Total', '', 150],
  ]);
});

test('filters above: one item, or some', () => {
  const wanted = { rows: ['Item'], pages: [{ field: 'Region', selected: 'North' }], values: ['Price'] };
  expect(cells(made(wanted))).toEqual([
    ['Region', 'North'],
    ['', ''],
    ['Row Labels', 'Sum of Price'],
    ['Coffee', 30],
    ['Tea', 60],
    ['Grand Total', 90],
  ]);
  expect(cells(made({ ...wanted, pages: [{ field: 'Region', hidden: ['South'] }] }))[0]).toEqual(['Region', '(Multiple Items)']);
});

test('sorted by the totals, and only the first', () => {
  const by = (more: object) =>
    cells(made({ rows: [{ field: 'Date', group: 'months', ...more }], values: ['Price'] }))
      .slice(1)
      .map(([label]) => label);
  expect(by({ sort: 'descending', sortBy: 0 })).toEqual(['Feb', 'Mar', 'Jan', 'Grand Total']);
  expect(by({ filters: [{ type: 'count', values: [1], data: 0 }] })).toEqual(['Feb', 'Grand Total']);
});

test('nothing of something negative is no -0, or each refresh would change it', () => {
  const book = createWorkbook({ sheets: [{ name: 'Pivot' }, { name: 'Data', rows: [{ table: 'Sales', columns: ['Region', 'Price'], rows: [['North', 0], ['South', -5]] }] }] });
  const table = made({ rows: ['Region'], values: [{ field: 'Price', showAs: 'percentOfTotal' }] }, book);
  expect(cells(table).slice(1)).toEqual([['North', 0], ['South', 1], ['Grand Total', 1]]);
  expect(refreshPivot(table, at).ops.filter((op) => op.path.at(-1) !== 'records')).toEqual([]);
});

test('shares of the whole, and of the item before', () => {
  const shown = (showAs: NonNullable<NewPivot['values']>[number]) =>
    cells(made({ rows: ['Region'], values: [showAs] }))
      .slice(1)
      .map(([, value]) => value);
  expect(shown({ field: 'Price', showAs: 'percentOfTotal', number: '0%' })).toEqual([0.6, 0.4, 1]);
  expect(shown({ field: 'Price', showAs: { as: 'difference', field: 'Region', item: { step: -1 } } })).toEqual(['', -30, '']);
});

test('refreshed after an edit: other totals, new items, and rows that are no longer needed are emptied', () => {
  const before = made({ rows: ['Region'], values: ['Price'] });
  const edited = applyAll(before, enterValue(before, select(1, 'A2'), 'East').ops);
  expect(cells(done(edited, refreshPivot(edited, at)))).toEqual([
    ['Row Labels', 'Sum of Price'],
    ['North', 80],
    ['South', 60],
    ['East', 10],
    ['Grand Total', 150],
  ]);
  const fewer = applyAll(before, deleteCells(before, select(1, 'A3:E3'), 'up').ops),
    after = applyAll(fewer, deleteCells(fewer, select(1, 'A4:E4'), 'up').ops);
  expect(cells(done(after, refreshPivot(after, at)))).toEqual([
    ['Row Labels', 'Sum of Price'],
    ['North', 90],
    ['Grand Total', 90],
  ]);
});

test('without changes there is nothing to refresh', () => {
  const workbook = made({
    rows: ['Region', 'Item'],
    columns: [{ field: 'Date', group: ['years', 'quarters'] }],
    values: ['Price', 'Pieces'],
  });
  expect(refreshPivot(workbook, at).ops).toEqual([]);
});

test('fields go elsewhere, and keep their settings', () => {
  const before = made({ rows: ['Region', { field: 'Item', sort: 'descending' }], values: ['Price'] });
  const after = done(before, changePivot(before, at, { rows: ['Item'], columns: ['Region'] }));
  expect(cells(after)).toEqual([
    ['Sum of Price', 'Column Labels', '', ''],
    ['Row Labels', 'North', 'South', 'Grand Total'],
    ['Tea', 60, 20, 80],
    ['Coffee', 30, 40, 70],
    ['Grand Total', 90, 60, 150],
  ]);
  expect(cells(done(after, changePivot(after, at, { columns: [], fields: { Item: { hidden: ['Tea'] } } })))).toEqual([
    ['Row Labels', 'Sum of Price'],
    ['Coffee', 70],
    ['Grand Total', 70],
  ]);
});

test('cells keep the look they were given, new ones look like others of their kind', () => {
  const before = made({ rows: ['Region'], values: ['Price'] }), bold = { font: { bold: true } }, { grid } = before.sheets[0]!;
  const own = {
    ...before,
    sheets: [{ ...before.sheets[0]!, grid: grid.edited({ cells: [[5, 1, { value: 90, format: bold }]] }) }, before.sheets[1]!],
  };
  const edited = applyAll(own, enterValue(own, select(1, 'A4'), 'East').ops),
    after = done(edited, refreshPivot(edited, at)).sheets[0]!.grid;
  expect([5, 6, 7].map((row) => after.cell(row, 1)?.format)).toEqual([bold, undefined, bold]);
});

test('a table is as wide as the caption of its columns when all of them are hidden, so that this goes with the next change', () => {
  const hidden = made({
    rows: ['Region'], columns: [{ field: 'Item', hidden: ['Tea', 'Coffee'] }], values: [], options: { totalRow: false, totalColumn: false },
  });
  expect(cells(hidden)).toEqual([['', 'Column Labels'], ['Row Labels', '']]);
  expect(cells(done(hidden, changePivot(hidden, at, { columns: [], values: ['Price'] })))).toEqual([['Row Labels', 'Sum of Price'], ['North', 90], ['South', 60]]);
});

test('formulas of calculated fields are of the sums', async () => {
  const { Calculation } = await import('../formula/index.ts');
  const calculation = new Calculation(data),
    wanted = { source: 'Sales', rows: ['Region'], formulas: { Each: 'Price/Pieces' }, values: ['Each'] };
  await calculation.finish();
  expect(cells(done(data, createPivot(data, at, wanted, { calculation })))).toEqual([
    ['Row Labels', 'Sum of Each'],
    ['North', 10],
    ['South', 10],
    ['Grand Total', 10],
  ]);
});

test('nothing is overwritten, and the data has to be there', () => {
  const full = applyAll(data, enterValue(data, select(0, 'B7'), 'x').ops);
  expect(createPivot(full, at, { source: 'Sales', rows: ['Region'], values: ['Price'] })).toMatchObject({
    ops: [], problem: 'occupied',
  });
  const row = applyAll(data, insertLines(data, select(1, 'A3'), 'rows').ops); // an empty one in the table
  expect(createPivot(row, select(1, 'A3'), { source: 'Sales', rows: ['Region'], values: ['Price'] })).toMatchObject({ ops: [], problem: 'occupied' });
  const merged = { ...data, sheets: [{ ...data.sheets[0]!, merges: ['A5:B6'] }, ...data.sheets.slice(1)] };
  expect(createPivot(merged, at, { source: 'Sales', rows: ['Region'], values: ['Price'] })).toMatchObject({ ops: [], problem: 'occupied' });
  expect(createPivot(data, at, { source: 'Nowhere', rows: [] })).toMatchObject({ ops: [], problem: 'source' });
  expect(createPivot(data, at, { source: 'Data!H1:J9', rows: [] })).toMatchObject({ ops: [], problem: 'source' }); // nothing there
  expect(() => createPivot(data, at, { source: 'Sales', rows: ['Color'] })).toThrow(/no field 'Color'.*Region, Item/);
});

test('tables of the same data share it, and are refreshed together', () => {
  const one = made({ rows: ['Region'], values: ['Price'] }),
    two = done(one, createPivot(one, select(0, 'F5'), { source: 'Sales', rows: ['Item'], values: ['Price'] }));
  expect([Object.keys(two.pivotCaches!).length, pivotAt(two, select(0, 'G6'))?.pivot.name]).toEqual([1, 'PivotTable2']);
  const edited = applyAll(two, enterValue(two, select(1, 'D2'), 1000).ops),
    after = done(edited, refreshPivot(edited, at)).sheets[0]!.grid;
  expect([after.cell(7, 1)?.value, after.cell(7, 6)?.value]).toEqual([1140, 1140]);
});

test('a table of data that has got a column since another one was made of it can show that, and the other one stays right', () => {
  const one = made({ rows: ['Region'], values: ['Price'] }), wider = applyAll(one, insertLines(one, select(1, 'B1:B9'), 'columns').ops);
  const named = ['Shop', 1, 2, 3, 4, 5].reduce((book: Workbook, value, row) => applyAll(book, enterValue(book, select(1, `B${row + 1}`), value).ops), wider);
  const two = done(named, createPivot(named, select(0, 'F5'), { source: 'Sales', rows: ['Item'], values: ['Shop'] })), { grid } = two.sheets[0]!;
  expect(two.pivotCaches![Object.keys(two.pivotCaches!)[0]!]!.fields.map(({ name }) => name)).toEqual(['Region', 'Shop', 'Item', 'Date', 'Price', 'Pieces']);
  expect([grid.cell(7, 1)?.value, grid.cell(7, 6)?.value]).toEqual([150, 15]);
});

test('an empty table keeps a place, until something is put into it', () => {
  const empty = made({}), { range } = empty.sheets[0]!.pivots![0]!;
  expect([range, empty.sheets[0]!.grid.used]).toEqual(['A5:C22', undefined]);
  expect(cells(done(empty, changePivot(empty, at, { values: ['Price'] })))).toEqual([['Sum of Price'], [150]]);
});

test('labels merged over all that they are for, and split again', () => {
  const level = { layout: 'tabular' } as const,
    rows = [
      { field: 'Region', ...level },
      { field: 'Item', ...level },
      { field: 'Pieces', ...level },
    ];
  const merged = made({
      rows,
      columns: [{ field: 'Date', group: 'years' }],
      values: ['Price', { field: 'Price', function: 'max' }],
      options: { merged: true },
    }),
    { merges, grid } = merged.sheets[0]!;
  // North has Coffee with one line and Tea with two, each with a total; then the totals of both regions and of all.
  expect(merges).toEqual(
    [
      'A13:C13', 'B9:C9', 'B12:C12', 'A18:C18', 'B15:C15', 'B17:C17', 'A19:C19', 'A8:A12', 'A14:A17', 'B10:B11', 'H6:H7', 'I6:I7',
      'D6:E6', 'F6:G6',
    ].toSorted((a, b) => merges!.indexOf(a) - merges!.indexOf(b)),
  );
  expect(grid.cell(7, 0)).toMatchObject({ value: 'North', format: { align: { horizontal: 'center', vertical: 'center' } } });
  expect(refreshPivot(merged, at).ops).toEqual([]);
  expect(done(merged, changePivot(merged, at, { options: { merged: undefined } })).sheets[0]!.merges).toBeUndefined();
});

test('columns get as wide as what is in them, if one can measure', () => {
  const { fonts } = environment,
    wanted = { source: 'Sales', rows: ['Region'], values: [{ field: 'Price', name: 'A rather long name for a sum' }] };
  const width = (workbook: Workbook) => workbook.sheets[0]!.grid.column(1)?.width;
  expect(width(done(data, createPivot(data, at, wanted, { fonts })))).toBeGreaterThan(20);
  expect(width(done(data, createPivot(data, at, { ...wanted, options: { fitsColumns: undefined } }, { fonts })))).toBeUndefined();
  // Whoever has calculated knows nothing yet of the cells that are new.
  expect(width(done(data, createPivot(data, at, wanted, { fonts, calculation: new Calculation(data) })))).toBe(width(done(data, createPivot(data, at, wanted, { fonts }))));
});

test('fewer values than before', () => {
  const before = made({ rows: ['Region', { values: true }], values: ['Price', 'Pieces'] });
  expect(cells(done(before, changePivot(before, at, { rows: ['Region'], values: ['Pieces'] })))).toEqual([
    ['Row Labels', 'Sum of Pieces'], ['North', 9], ['South', 6], ['Grand Total', 15],
  ]);
});

test('sorted by a value that is new', () => {
  const before = made({ rows: ['Region'], values: ['Price', 'Pieces'] });
  const after = changePivot(before, at, {
    rows: [{ field: 'Region', sort: 'ascending', sortBy: 1 }],
    values: ['Pieces', { field: 'Price', function: 'max' }],
  });
  expect(cells(done(before, after))).toEqual([
    ['Row Labels', 'Sum of Pieces', 'Max of Price'], ['South', 6, 40], ['North', 9, 50], ['Grand Total', 15, 50],
  ]);
});

test('an item above the table is spelled as in the data, and forgotten when the field goes elsewhere', () => {
  const before = made({ rows: ['Item'], pages: [{ field: 'Region', selected: 'NORTH' }], values: ['Price'] });
  expect(cells(before)[0]).toEqual(['Region', 'North']);
  expect(cells(done(before, changePivot(before, at, { rows: ['Region'], pages: [] })))).toEqual([
    ['Row Labels', 'Sum of Price'], ['North', 90], ['South', 60], ['Grand Total', 150],
  ]);
});

test('items with equal totals stay where they are', () => {
  const changed = enterValue(data, select(1, 'D3'), '50').ops, before = made(
    { rows: [{ field: 'Region', sort: 'descending', sortBy: 0, blankLine: true }, 'Item'], values: ['Price'] },
    applyAll(data, changed),
  );
  expect(cells(before).map(([region]) => region)).toEqual([
    'Row Labels', 'North', 'Coffee', 'Tea', '', 'South', 'Coffee', 'Tea', '', 'Grand Total',
  ]);
  expect(refreshPivot(before, at).ops).toEqual([]);
});

test('an item in two spellings is one', () => {
  const { fields } = made({ rows: [{ field: 'Region', hidden: ['south', 'South'], captions: [['north', 'A'], ['North', 'B']] }] })
    .sheets[0]!.pivots![0]!;
  expect(fields).toEqual({ Region: { hidden: ['South'], captions: [['North', 'B']] } });
});

test('days of quarters: each day of a year is an item, those with data are shown', () => {
  const rows = [{ field: 'Date', group: ['quarters', 'days'] }] as const;
  expect(cells(made({ rows, values: ['Price'] }))).toEqual([
    ['Row Labels', 'Sum of Price'],
    ['Qtr1', 150], ['10-Jan', 10], ['20-Jan', 20], ['5-Feb', 30], ['11-Feb', 40], ['1-Mar', 50],
    ['Grand Total', 150],
  ]);
});

test('a table with more lines than a sheet has rows is refused before it is made', () => {
  const rows = Array.from({ length: 2_000 }, (_, i) => [i, `${i}`, i % 7]);
  const large = createWorkbook({ sheets: [{ name: 'Pivot' }, { name: 'Data', rows: [['A', 'B', 'C'], ...rows] }] });
  const all = ['A', 'B', 'C'].map((field) => ({ field, showEmpty: true }));
  expect(createPivot(large, at, { source: 'Data!A1:C2001', rows: all, values: ['C'] })).toMatchObject({ ops: [], problem: 'size' });
  expect(createPivot(large, at, { source: 'Data!A1:C2001', rows: ['A'], values: ['C'] }).problem).toBeUndefined();
});

test('a table whose header is not shown has the names of its columns all the same', () => {
  const [table] = data.sheets[1]!.tables!, { top, ...area } = parseRange(table!.range)!;
  const bare = applyAll(data, [{ path: ['sheets', 1, 'tables', 0], set: { ...table!, header: false, range: rangeName({ ...area, top: top + 1 }) } }]);
  expect(cells(made({ rows: ['Region'], values: ['Price'] }, bare))).toEqual(cells(made({ rows: ['Region'], values: ['Price'] })));
});
