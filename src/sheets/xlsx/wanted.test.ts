// What Excel 2021 wants of a file beyond what the documents say: without it the file is not opened, or something is shown otherwise.
// Asked of it with one small workbook for each feature (tools/office/features.ts).
import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { Package } from '../../core/package/opc.ts';
import { richText } from '../../core/text/text.ts';
import { createWorkbook, read, write, type CellComment, type NewSheet, type Workbook } from '../index.ts';
import type { PivotCache, PivotValue } from '../model.ts';
import { select } from '../edit/selection.ts';
import { insertSlicers } from '../edit/slicers.ts';
import { toggleTotals } from '../edit/tables.ts';
import { calculate } from '../formula/index.ts';
import { environment } from '../layout/testing.ts';

const book = (sheet: Omit<NewSheet, 'name'>, more: Partial<Workbook> = {}): Workbook =>
  ({ ...createWorkbook({ sheets: [{ name: 'S', ...sheet }] }), ...more });
const partOf = async (workbook: Workbook, part: string): Promise<string> =>
  new TextDecoder().decode(Package.read(await write(workbook)).data(part));
const SHEET = '/xl/worksheets/sheet1.xml';

test('the colors of a data bar are those that its attributes speak of, in that order, and the axis has one', async () => {
  const colorsOf = async (more: object): Promise<string[]> => {
    const bar = { type: 'bar', color: { rgb: '4472C4' }, min: { type: 'min' }, max: { type: 'max' }, ...more } as never;
    const text = await partOf(book({ rows: [[1], [2]], conditions: [{ ranges: 'A1:A2', rule: bar }] }), SHEET);
    return [...text.split('<x14:dataBar')[1]!.matchAll(/<x14:(\w+Color) rgb="FF(\w+)"/g)].map(([, name, rgb]) => `${name} ${rgb}`);
  };
  expect(await colorsOf({ axis: { position: 'automatic' } })).toEqual(['axisColor 000000']);
  expect(await colorsOf({ axis: { position: 'none' } })).toEqual([]);
  expect(await colorsOf({
    border: { rgb: 'C00000' }, negative: { fill: { rgb: 'FF0000' }, border: { rgb: '00B050' } }, axis: { position: 'middle', color: { rgb: '123456' } },
  })).toEqual(['borderColor C00000', 'negativeFillColor FF0000', 'negativeBorderColor 00B050', 'axisColor 123456']);
});

test('threads and who wrote them have GUIDs, and all who did are among the people', async () => {
  const said = (id: string, more: Partial<CellComment>): CellComment => ({ id, cell: 'A1', text: richText(id), threaded: true, ...more });
  const own = '{0A1B2C3D-0000-4000-8000-000000000001}', comments = [
    said('c1', { author: 'Ada' }), said('c2', { author: 'user 7', parent: 'c1' }), said('c3', { cell: 'B1' }), said(own, { cell: 'C1', author: own }),
  ];
  const workbook = book({ rows: [[1]], comments }, { people: { 'user 7': 'Grace', [own]: 'Edsger' } });
  const { people = {}, sheets: [sheet] } = await read(await write(workbook)), found = sheet!.comments!;
  const ids = [...Object.keys(people), ...found.map(({ id }) => id)];
  expect(ids.filter((id) => !/^\{[\dA-F]{8}(-[\dA-F]{4}){3}-[\dA-F]{12}\}$/.test(id))).toEqual([]);
  expect(found.map(({ author }) => people[author!])).toEqual(['Ada', 'Grace', 'Author', 'Edsger']);
  expect(found[1]!.parent).toBe(found[0]!.id);
  expect(new Set(found.map(({ id }) => id)).size).toBe(4);
  expect(found[3]).toMatchObject({ id: own, author: own });
  expect(await partOf(workbook, '/xl/threadedComments/threadedComment1.xml')).toBe(await partOf(workbook, '/xl/threadedComments/threadedComment1.xml'));
});

test('a height for all rows that somebody chose says so, or Excel measures the default font', async () => {
  const withDefaults = (defaults: NonNullable<Workbook['sheets'][number]['defaults']>): Workbook => book({ rows: [[1]], defaults });
  const written = async (workbook: Workbook): Promise<string | undefined> => /<sheetFormatPr[^>]*>/.exec(await partOf(workbook, SHEET))?.[0];
  const chosen = withDefaults({ rowHeight: 24, custom: true }), usual = withDefaults({ rowHeight: 14.4 });
  expect(await written(chosen)).toBe('<sheetFormatPr defaultRowHeight="24" customHeight="1"/>');
  expect(await written(usual)).toBe('<sheetFormatPr defaultRowHeight="14.4"/>');
  for (const format of ['xlsx', 'xlsb', 'xls'] as const) {
    expect((await read(await write(chosen, format))).sheets[0]!.defaults, format).toMatchObject({ rowHeight: 24, custom: true });
    expect((await read(await write(usual, format))).sheets[0]!.defaults, format).not.toHaveProperty('custom');
  }
});

test('the name of a table alone has brackets in the formulas of a file', async () => {
  const workbook = createWorkbook({
    names: { All: 'Fruit' },
    sheets: [{
      name: 'S', cells: { A1: { table: 'Fruit', columns: ['N'], rows: [[1], [2]] }, D1: { formula: 'ROWS(fruit)+Fruits+LEN("Fruit")' }, D2: { formula: 'SUM(Fruit[N])' } },
    }],
  });
  expect([...(await partOf(workbook, SHEET)).matchAll(/<f>(.*?)<\/f>/g)].map(([, text]) => text)).toEqual(['ROWS(fruit[])+Fruits+LEN("Fruit")', 'SUM(Fruit[N])']);
  expect(await partOf(workbook, '/xl/workbook.xml')).toContain('>Fruit[]</definedName>');
});

test("a name that Excel's xlsb has in place of a table without brackets is none", async () => {
  const sheet = { name: 'S', cells: { A1: { table: 'Fruit', columns: ['N'], rows: [[1], [2]] } } } as const;
  const names = { Fruits: '#NAME?', Other: '#NAME?' }, file = Package.read(await write(createWorkbook({ names, sheets: [sheet] }), 'xlsx'));
  file.set('/xl/workbook.xml', file.type('/xl/workbook.xml'), new TextEncoder().encode(new TextDecoder().decode(file.data('/xl/workbook.xml')).replace('"Fruits"', '"Fruit"')));
  expect((await read(file.write())).names.map(({ name }) => name)).toEqual(['Other']);
});

test('slicers never say that their pivot cache is 0, which a workbook may call it', async () => {
  const rows = [['Kind', 'Count'], ['a', 1], ['b', 2]];
  const made = await calculate(createWorkbook({ sheets: [{ name: 'S', rows }, { name: 'P', pivots: [{ source: 'S!A1:B3', at: 'A3', rows: ['Kind'], values: ['Count'] }] }] }));
  const { ops } = insertSlicers(made, select(1, 'A4'), ['Kind'], { fonts: environment.fonts }), { sheets, pivotCaches, ...rest } = applyAll(made, ops);
  const workbook = {
    ...rest, pivotCaches: { 0: Object.values(pivotCaches!)[0]! },
    sheets: sheets.map((sheet) => (sheet.pivots ? { ...sheet, pivots: sheet.pivots.map((pivot) => ({ ...pivot, cache: '0' })) } : sheet)),
  };
  expect(await partOf(workbook, '/xl/workbook.xml')).toContain('<pivotCache cacheId="0"');
  expect(await partOf(workbook, '/xl/slicerCaches/slicerCache1.xml')).toContain('<tabular pivotCacheId="1"');
  expect(await partOf(workbook, '/xl/pivotCache/pivotCacheDefinition0.xml')).toContain('<x14:pivotCacheDefinition pivotCacheId="1"');
});

test('a field of a pivot cache tells the kinds of all its items, also of those that no record has any more', async () => {
  const headOf = async (items: readonly PivotValue[]): Promise<string> => {
    const rows = [['Kind', 'Count'], [1, 1], [2, 2]];
    const made = createWorkbook({ sheets: [{ name: 'S', rows }, { name: 'P', pivots: [{ source: 'S!A1:B3', at: 'A3', rows: ['Kind'], values: ['Count'] }] }] });
    const [[key, cache]] = Object.entries(made.pivotCaches!) as [[string, PivotCache]], [kind, ...others] = cache.fields;
    const workbook = { ...made, pivotCaches: { [key]: { ...cache, fields: [{ ...kind!, items: [1, 2, ...items] }, ...others] } } };
    return /<sharedItems[^>]*>/.exec(await partOf(workbook, `/xl/pivotCache/pivotCacheDefinition${key}.xml`))![0];
  };
  const number = 'containsNumber="1"', whole = `${number} containsInteger="1" minValue="1" maxValue="2"`;
  expect(await headOf([])).toBe(`<sharedItems containsSemiMixedTypes="0" containsString="0" ${whole} count="2">`);
  expect(await headOf([null])).toBe(`<sharedItems containsString="0" containsBlank="1" ${whole} count="3">`);
  expect(await headOf(['old'])).toBe(`<sharedItems containsMixedTypes="1" ${whole} count="3">`);
  expect(await headOf([1.5])).toBe(`<sharedItems containsSemiMixedTypes="0" containsString="0" ${number} minValue="1" maxValue="2" count="3">`);
});

test('a table with totals does not say any more that it never had them', async () => {
  const table = { table: 'Fruit', columns: ['N'], rows: [[1], [2]] } as const, made = book({ rows: [table] });
  const extra = '<x:table totalsRowShown="0"/>', withExtra = { ...made, sheets: made.sheets.map((sheet) => ({ ...sheet, tables: sheet.tables!.map((one) => ({ ...one, extra })) })) };
  expect(await partOf(withExtra, '/xl/tables/table1.xml')).toContain('totalsRowShown="0"');
  const now = await partOf(applyAll(withExtra, toggleTotals(withExtra, select(0, 'A1')).ops), '/xl/tables/table1.xml');
  expect(now).toContain('totalsRowCount="1"');
  expect(now).not.toContain('totalsRowShown');
});

test('a filter or a table that sorts columns does not say so: Excel would not open the file', async () => {
  const sort = { range: 'A1:B3', byColumn: true, keys: [{ range: 'A2:B2' }] }, rows = [['a', 'b'], [2, 1], [4, 3]];
  const tables = [{ id: '1', name: 'T', range: 'A1:B3', columns: [{ name: 'a' }, { name: 'b' }], filter: { range: 'A1:B3' }, sort }];
  expect(await partOf(book({ rows, filter: { range: 'A1:B3', sort } }), SHEET)).toContain('<autoFilter ref="A1:B3"/>');
  expect(await partOf(book({ rows, tables }), '/xl/tables/table1.xml')).not.toContain('sortState');
  expect(await partOf(book({ rows, filter: { range: 'A1:B3' }, sort }), SHEET)).toContain('<sortState ref="A1:B3" columnSort="1">');
});
