import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import type { KeptPart } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import { child, elements, parseXml, serialize } from '../../core/package/xml.ts';
import { strictPackage } from '../../../test/strict/packages.ts';
import { enterValue } from '../edit/enter.ts';
import { select } from '../edit/selection.ts';
import { duplicateSheet, renameSheet } from '../edit/sheets.ts';
import { deleteLines, insertLines } from '../edit/structure.ts';
import { convertToRange, resizeTable, toggleTotals } from '../edit/tables.ts';
import { createWorkbook, read, write, type Workbook } from '../index.ts';
import { parseRange } from '../refs.ts';
import { RecordWriter } from '../xlsb/records.ts';
import { shapesOf } from '../xlsb/shapes/index.ts';
import { writeTree } from '../xlsb/tree.ts';

const QUERY = '<x:queryTable name="Query from X" connectionId="1" growShrinkType="overwriteClear"><x:queryTableRefresh nextId="9"><x:queryTableFields count="2">' +
  '<x:queryTableField id="3" name="City" tableColumnId="5"/><x:queryTableField id="4" name="People" tableColumnId="2"/></x:queryTableFields></x:queryTableRefresh></x:queryTable>';
const EXCEL = 'application/vnd.ms-excel.', OPEN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
// A workbook as it is read from a file with a table that a query fills.
function filled(format: 'xlsx' | 'xlsb'): Workbook {
  const made = createWorkbook({ sheets: [{ name: 'S', rows: [{ table: 'Cities', columns: ['City', 'People'], rows: [['Oslo', 1], ['Rome', 2], ['Bern', 3]] }] }] });
  const records = new RecordWriter(), root = parseXml(QUERY);
  writeTree(records, root, shapesOf(root.name)!, {} as never);
  const query: KeptPart = {
    ...(format === 'xlsx' ? { type: `${OPEN}queryTable+xml`, data: new TextEncoder().encode(QUERY.replace('<x:queryTable ', `<x:queryTable xmlns:x="${MAIN}" `)) }
      : { type: `${EXCEL}queryTable`, data: records.out.copy() }),
    from: { source: '/xl/tables/table1.xml', id: 'rId1', type: 'queryTable' },
  };
  const extra = '<x:table tableType="queryTable"><x:tableColumns><x:tableColumn name="City" id="5" uniqueName="5" queryTableFieldId="3"/>' +
    '<x:tableColumn name="People" id="2" uniqueName="2" queryTableFieldId="4"/></x:tableColumns></x:table>';
  return {
    ...made, names: [{ name: 'Query_from_X', formula: 'S!$A$1:$B$4', sheet: made.sheets[0]!.id, hidden: true }],
    sheets: made.sheets.map((sheet) => ({ ...sheet, tables: sheet.tables!.map((table) => ({ ...table, extra })) })),
    kept: { format, parts: { [`/xl/queryTables/queryTable1.${format === 'xlsx' ? 'xml' : 'bin'}`]: query } },
  };
}
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', at = (range: string) => select(0, range);
type Edit = (workbook: Workbook) => { readonly ops: Parameters<typeof applyAll>[1] };
const beside: Edit = (workbook) => resizeTable(applyAll(workbook, enterValue(workbook, at('C1'), 'New').ops), at('A1'), parseRange('A1:C4')!);

// What the name stands for, and the fields: names of those from the query, with the columns they are for.
async function seen(workbook: Workbook): Promise<string> {
  const data = await write(workbook, 'xlsx'), file = Package.read(data), part = (name: string): string => new TextDecoder().decode(file.data(name));
  expect(strictPackage(data)).toEqual([]);
  const query = part('/xl/queryTables/queryTable1.xml'), said = (/ unbound[^>]*/.exec(query)?.[0] ?? '').replaceAll(/ unboundColumns|"/g, ' ').trim();
  const fields = [...query.matchAll(/<(?:x:)?queryTableField ([^>]*)\/>/g)].map(([, text = '']) => `${/name="([^"]*)"/.exec(text)?.[1] ?? '-'} ${/tableColumnId="(\d+)"/.exec(text)![1]}`);
  const name = /<definedName name="Query_from_X" hidden="1" localSheetId="0">([^<]*)</.exec(part('/xl/workbook.xml'))?.[1];
  return [name, fields.join(', '), said, [...query.matchAll(/<deletedField name="([^"]*)"/g)].map(([, text]) => `without ${text}`).join()].filter(Boolean).join('; ');
}

test.each<[string, Edit, string]>([
  ['nothing', () => ({ ops: [] }), 'S!$A$1:$B$4; City 5, People 2'],
  ['a column beside it', beside, 'S!$A$1:$B$4; City 5, People 2, - 1; Right= 1'],
  ['a column in it', (workbook) => insertLines(workbook, at('B1'), 'columns'), 'S!$A$1:$C$4; City 5, - 1, People 2'],
  ['another name for the first column', (workbook) => enterValue(workbook, at('A1'), 'Town'), 'S!$B$1:$B$4; - 1, People 2; Left= 1; without City'],
  ['a column less', (workbook) => deleteLines(workbook, at('B1'), 'columns'), 'S!$A$1:$A$4; City 5; without People'],
  ['fewer rows', (workbook) => resizeTable(workbook, at('A1'), parseRange('A1:B3')!), 'S!$A$1:$B$3; City 5, People 2'],
  ['totals, which are not of the query', (workbook) => toggleTotals(workbook, at('A1')), 'S!$A$1:$B$4; City 5, People 2'],
  ['another name for the sheet', (workbook) => renameSheet(workbook, at('A1'), 'Towns'), 'Towns!$A$1:$B$4; City 5, People 2'],
  ['no names', () => ({ ops: [{ path: ['names'], at: 0, remove: 1, insert: [] }] }), 'S!$A$1:$B$4; City 5, People 2'],
])('a query follows its table: %s', async (_, edit, wanted) => {
  const workbook = filled('xlsx');
  expect(await seen(applyAll(workbook, edit(workbook).ops))).toBe(wanted);
});

test('in an xlsb too, where the query is in records', async () => {
  const workbook = filled('xlsb'), back = await read(await write(applyAll(workbook, beside(workbook).ops), 'xlsb'));
  expect(back.names).toMatchObject([{ name: 'Query_from_X', formula: 'S!$A$1:$B$4', hidden: true }]);
  const data = Object.values(back.kept!.parts).find(({ type }) => type.includes('queryTable'))!.data;
  const records = new RecordWriter(), wanted = QUERY.replace('nextId="9"', 'nextId="10" unboundColumnsRight="1"').replace('</x:queryTableFields>', '<x:queryTableField id="9" dataBound="0" tableColumnId="1"/></x:queryTableFields>');
  writeTree(records, parseXml(wanted), shapesOf('x:queryTable')!, {} as never);
  expect(Buffer.from(data).toString('hex')).toBe(Buffer.from(records.out.copy()).toString('hex'));
});

test('reordering query columns moves their original fields and leaves their numbers reserved', async () => {
  const book = filled('xlsx'), table = book.sheets[0]!.tables![0]!;
  const columns = [table.columns[1]!, { name: 'A\nB' }, table.columns[0]!];
  const moved = { ...table, columns, range: 'A1:C4', filter: { range: 'A1:C4' } };
  const workbook = { ...book, sheets: [{ ...book.sheets[0]!, tables: [moved] }] };
  expect(await seen(workbook)).toBe('S!$A$1:$C$4; People 2, - 1, City 5');
  const saved = Package.read(await write(workbook, 'xlsx'));
  const kept = child(saved.xml('/xl/tables/table1.xml'), 'x:tableColumns');
  expect([...elements(kept)].map(({ attributes: { name, id, queryTableFieldId } }) => [name, id, queryTableFieldId]))
    .toEqual([['People', '2', '4'], ['A_x000a_B', '1', '9'], ['City', '5', '3']]);
});

test('a table without its query is one like others', async () => {
  const workbook = filled('xlsx'), tableIn = async (now: Workbook, format: 'xlsx' | 'xlsb', i = 0) => (await read(await write(now, format))).sheets[i]!.tables![0]!;
  expect((await tableIn(workbook, 'xlsx')).extra).toContain('tableType="queryTable"');
  for (const table of [await tableIn(workbook, 'xlsb'), await tableIn(filled('xlsb'), 'xlsx'), await tableIn(applyAll(workbook, duplicateSheet(workbook, at('A1')).ops), 'xlsx', 1)]) {
    expect(table.columns.map(({ name }) => name)).toEqual(['City', 'People']);
    expect(table.extra ?? '').not.toMatch(/tableType|queryTableFieldId/);
  }
  const { ops } = convertToRange(workbook, at('A1'));
  expect(strictPackage(await write(applyAll(workbook, ops), 'xlsx'))).toEqual([]);
  expect(serialize(parseXml(QUERY))).toBe(QUERY);
});
