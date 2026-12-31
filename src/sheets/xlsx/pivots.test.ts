import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { Package } from '../../core/package/opc.ts';
import { changePivot, enterValue, refreshPivot, select } from '../edit/index.ts';
import { calculate } from '../formula/index.ts';
import { createWorkbook, EMPTY_GRID, read, write, type NewPivot, type PivotTable, type Workbook } from '../index.ts';

const made = (wanted: Omit<NewPivot, 'source'>): Promise<Workbook> =>
  calculate(
    createWorkbook({
      sheets: [
        {
          name: 'Data',
          rows: [
            {
              table: 'Sales',
              columns: ['Region', 'Date', 'Price', 'Net'],
              rows: [
                ['North', new Date(2026, 0, 5), 10, { formula: '[@Price]*2' }],
                ['South', new Date(2027, 1, 5), 20, { formula: '[@Price]*2' }],
                [null, new Date(2027, 2, 5), 30, { formula: '[@Price]*2' }],
              ],
            },
          ],
        },
        { name: 'Pivot', pivots: [{ at: 'A3', source: 'Sales', ...wanted }] },
      ],
    }),
  );
const TABLE = '/xl/pivotTables/pivotTable1.xml',
  CACHE = '/xl/pivotCache/pivotCacheDefinition1.xml',
  RECORDS = '/xl/pivotCache/pivotCacheRecords1.xml';
const fileOf = async (workbook: Workbook): Promise<Package> => Package.read(await write(workbook));
const textOf = (file: Package, part: string): string => new TextDecoder().decode(file.data(part));
const again = async (workbook: Workbook): Promise<Workbook> => read(await write(workbook), { name: 'a.xlsx' });
const known = ({ sheets, pivotCaches = {} }: Workbook): object => ({
  pivots: sheets[1]!.pivots!.map(({ xml: _, cache: _cache, ...pivot }: PivotTable) => pivot),
  caches: Object.values(pivotCaches).map(({ xml: _, records: _records, ...cache }) => cache),
});

test.each<readonly [string, Omit<NewPivot, 'source'>]>([
  ['values down the rows', { rows: ['Region', { values: true }], values: ['Price', { field: 'Price', function: 'count' }] }],
  [
    'fields everywhere, values in the columns',
    {
      rows: ['Region'],
      columns: [{ field: 'Date', group: ['years', 'months'] }],
      pages: [{ field: 'Net', selected: 20 }],
      values: ['Price', { field: 'Price', function: 'count' }],
    },
  ],
  [
    'settings of fields',
    {
      rows: [
        {
          field: 'Region', layout: 'tabular', sort: 'descending', sortBy: 0,
          hidden: ['South'],
          captions: [[null, 'Nobody']],
          subtotals: ['sum', 'max'],
          repeat: true,
        },
        { field: 'Date', collapsed: [46_027] },
      ],
      values: ['Net'],
    },
  ],
  ['groups of numbers', { rows: [{ field: 'Price', group: { start: 0, end: 40, step: 20 } }], values: ['Net'] }],
  [
    'filters',
    {
      rows: [
        { field: 'Region', filters: [{ type: 'captionBeginsWith', values: ['N'] }] },
        { field: 'Date', filters: [{ type: 'count', values: [2], data: 0 }] },
      ],
      values: ['Net'],
    },
  ],
  [
    'shares',
    {
      rows: ['Region'],
      values: [
        { field: 'Net', showAs: 'percentOfTotal', number: '0.0%' },
        { field: 'Net', name: 'Rank', showAs: { as: 'rankDescending', field: 'Region' } },
        { field: 'Net', name: 'More', showAs: { as: 'difference', field: 'Region', item: 'North' } },
      ],
    },
  ],
  [
    'options and formulas',
    {
      rows: ['Region'],
      formulas: { Twice: 'Price*2' },
      values: ['Twice'],
      options: { totalRow: false, empty: '-', rowCaption: 'Where', indent: 3, dataLayout: 'tabular', classic: true },
      style: { name: 'PivotStyleDark1' },
    },
  ],
])('what is written from the model alone comes back: %s', async (_, wanted) => {
  const workbook = await made(wanted);
  expect(known(await again(workbook))).toEqual(known(workbook));
});

test('the records are made from the cells the data is in', async () => {
  const file = await fileOf(await made({ rows: ['Region'], values: ['Net'] })), cache = textOf(file, CACHE);
  expect(cache).toMatch(/recordCount="3"/);
  expect(cache).not.toMatch(/refreshOnLoad/);
  expect(textOf(file, RECORDS)).toContain('<r><x v="1"/><d v="2027-02-05T00:00:00"/><n v="20"/><n v="40"/></r>');
});

test('if the data has changed since, whoever opens the file is to work the table out again', async () => {
  const workbook = await made({ rows: ['Region'], values: ['Net'] }),
    edited = applyAll(workbook, enterValue(workbook, select(0, 'A2'), 'East').ops);
  const file = await fileOf(edited);
  expect(textOf(file, CACHE)).toMatch(/saveData="0" refreshOnLoad="1"/);
  expect(file.has(RECORDS)).toBe(false);
});

test('of a table that was read and then refreshed, what the model does not know stays, for the items it was for', async () => {
  const first = await again(await made({ rows: ['Region'], values: ['Net'] })),
    [data, sheet] = first.sheets,
    [pivot] = sheet!.pivots!;
  const formats =
    '<x:formats count="1"><x:format dxfId="0"><x:pivotArea><x:references count="1"><x:reference field="0" count="1"><x:x v="1"/></x:reference></x:references></x:pivotArea></x:format></x:formats>';
  const xml = pivot!
    .xml!.replace('<x:pivotTableStyleInfo', `${formats}<x:pivotTableStyleInfo`)
    .replace(' indent="0"', ' indent="0" vacatedStyle="Old"');
  const workbook = { ...first, sheets: [data!, { ...sheet!, pivots: [{ ...pivot!, xml }] }] },
    edited = applyAll(workbook, enterValue(workbook, select(0, 'A2'), 'Aland').ops);
  const text = textOf(await fileOf(applyAll(edited, refreshPivot(edited, select(1, 'A4')).ops)), TABLE);
  expect(text).toContain('vacatedStyle="Old"');
  expect(text).toMatch(/<formats count="1">.*<x v="1"\/>.*<\/formats>/);
  const changed = applyAll(workbook, changePivot(workbook, select(1, 'A4'), { rows: ['Date'] }).ops);
  expect(textOf(await fileOf(changed), TABLE)).not.toContain('<formats');
});

test.each(['workbook', 'pivot table'])('a lost %s link to the pivot cache is rebuilt from the other one', async (missing) => {
  const book = await made({ rows: ['Region'], values: ['Price'] }), file = await fileOf(book);
  const workbook = '/xl/workbook.xml', part = missing === 'workbook' ? workbook : TABLE;
  file.unrelate(part, file.relationships(part).find(({ type }) => type === 'pivotCacheDefinition')!.id);
  if (part === workbook) file.set(part, file.type(part), textOf(file, part).replace(/<pivotCaches>.*?<\/pivotCaches>/, ''));
  const opened = await read(file.write(), { name: 'pivot.xlsx' });
  expect(known(opened)).toEqual(known(book));
  const revised = applyAll(opened, enterValue(opened, select(0, 'C2'), 80).ops);
  const refreshed = applyAll(revised, refreshPivot(revised, select(1, 'A4')).ops);
  const saved = await fileOf(refreshed);
  expect(saved.related(workbook, 'pivotCacheDefinition')).toBe(CACHE);
  expect(saved.related(TABLE, 'pivotCacheDefinition')).toBe(CACHE);
  expect(saved.related(CACHE, 'pivotCacheRecords')).toBe(RECORDS);
  const copy = await read(saved.write(), { name: 'pivot.xlsx' });
  expect(copy.sheets[1]!.pivots![0]!.cache).toBeDefined();
  expect(copy.sheets[1]!.grid.cell(3, 1)?.value).toBe(80);
  expect(copy.sheets[1]!.grid.cell(6, 1)?.value).toBe(130);
});

test('a table that asks for a refresh and has nothing in its cells is worked out by the reader', async () => {
  const book = await made({ rows: ['Region'], values: ['Price'] }),
    [data, sheet] = book.sheets;
  const file = await fileOf({ ...book, sheets: [data!, { ...sheet!, grid: EMPTY_GRID }] });
  const opened = async (): Promise<Workbook> => read(file.write(), { name: 'a.xlsx' });
  expect((await opened()).sheets[1]!.grid.cell(3, 1)?.value).toBeUndefined();
  file.set(
    CACHE,
    file.type(CACHE),
    textOf(file, CACHE).replace('<pivotCacheDefinition ', '<pivotCacheDefinition refreshOnLoad="1" '),
  );
  const { grid } = (await opened()).sheets[1]!;
  expect([...grid.cells({ top: 2, left: 0, bottom: 6, right: 1 })].map(([, , { value }]) => value)).toEqual([
    'Row Labels', 'Sum of Price', 'North', 10, 'South', 20, '(blank)', 30, 'Grand Total', 60,
  ]);
});

test('data in whole columns is where Excel looks for it', async () => {
  const book = await calculate(createWorkbook({
    sheets: [
      { name: 'Data', rows: [['Region', 'Price'], ['North', 1], ['South', 2]] },
      { name: 'Pivot', pivots: [{ at: 'A3', source: 'Data!A:B', rows: ['Region'], values: ['Price'] }] },
    ],
  }));
  expect(textOf(await fileOf(book), CACHE)).toContain('<worksheetSource ref="A1:B1048576" sheet="Data"/>');
  const { pivotCaches, sheets } = await again(book), values = [...sheets[1]!.grid.cells()].map(([, , { value }]) => value);
  expect(Object.values(pivotCaches!)[0]!.source).toBe('Data!A:B');
  expect(values).toEqual(['Row Labels', 'Sum of Price', 'North', 1, 'South', 2, '(blank)', 'Grand Total', 3]);
});

test('values in the rows say so, or Excel does not open the file', async () => {
  const rootOf = async (wanted: Omit<NewPivot, 'source'>): Promise<string> => /<pivotTableDefinition[^>]*>/.exec(textOf(await fileOf(await made(wanted)), TABLE))![0];
  const values = ['Price', { field: 'Price', function: 'count' }] as const;
  expect(await rootOf({ rows: ['Region', { values: true }], values })).toMatch(/ dataOnRows="1"(?!.* dataPosition)/);
  expect(await rootOf({ rows: [{ values: true }, 'Region'], values })).toMatch(/ dataOnRows="1" dataPosition="0"/);
  expect(await rootOf({ rows: ['Region'], values })).not.toMatch(/dataOnRows|dataPosition/);
});
