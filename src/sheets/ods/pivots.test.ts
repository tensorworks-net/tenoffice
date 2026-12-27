import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { renameSheet } from '../edit/sheets.ts';
import { insertLines } from '../edit/structure.ts';
import { after, at } from '../edit/testing.ts';
import { xlsx } from '../xlsx/index.ts';
import { fods, ods } from './index.ts';

const source = createWorkbook({ sheets: [
  { name: 'Stock', rows: [['Item', 'Units'], ['Lime', 7], ['Pear', 12], ['Peach', 4]] },
  { name: 'Summary', cells: { A1: 'Filter', A3: [
    ['Sum - Units', 'Color'], ['Item', 'Green', 'Orange', 'All'],
    ['Lime', 7, null, 7], ['Peach', null, 4, 4], ['Pear', 12, null, 12], ['All', 19, 4, 23],
  ] } },
] });
const table = `<table:data-pilot-tables><table:data-pilot-table table:name="StockSummary" table:target-range-address="Summary.A1:Summary.D8">
  <table:source-cell-range table:cell-range-address="Stock.A1:Stock.B4"/>
  <table:data-pilot-field table:source-field-name="Color" table:orientation="column">
    <table:data-pilot-groups table:is-group-field="true" table:source-field-name="Item">
      <table:data-pilot-group table:name="Orange"><table:data-pilot-member table:name="Peach"/></table:data-pilot-group>
      <table:data-pilot-group table:name="Green"><table:data-pilot-member table:name="Pear"/><table:data-pilot-member table:name="Lime"/></table:data-pilot-group>
    </table:data-pilot-groups>
  </table:data-pilot-field>
  <table:data-pilot-field table:orientation="row" table:source-field-name="Item"/>
  <table:data-pilot-field table:orientation="row" table:is-data-layout-field="true"/>
  <table:data-pilot-field table:orientation="data" table:source-field-name="Units" table:function="sum"/>
</table:data-pilot-table></table:data-pilot-tables>`;

async function imported(definition = table, book = source) {
  const file = new TextDecoder().decode(await fods.write!(book));
  return fods.read!(new TextEncoder().encode(file.replace('</office:spreadsheet>', definition + '</office:spreadsheet>')));
}

test('a grouped DataPilot stays a pivot after ODS and XLSX saves', async () => {
  const book = await imported();
  const saved = await ods.read!(await ods.write!(book));
  expect(saved.sheets[1]!.pivots![0]!.xml).toContain('table:data-pilot-groups');
  const office = await xlsx.read!(await xlsx.write!(saved));
  for (const doc of [book, saved, office]) {
    const sheet = doc.sheets[1]!, pivot = sheet.pivots![0]!;
    expect(pivot).toMatchObject({
      name: 'StockSummary', range: 'A3:D8', rowFields: [0], columnFields: [2],
      dataFields: [{ field: 1, name: 'Sum - Units' }], options: { totalCaption: 'All' },
    });
    expect(pivot.body?.columns).toEqual([{ items: ['Green'] }, { items: ['Orange'] }, { kind: 'grand' }]);
    const cache = doc.pivotCaches![pivot.cache!]!;
    expect(cache.source).toBe('Stock!A1:B4');
    expect(cache.fields[2]).toMatchObject({
      name: 'Color', items: ['Orange', 'Green'], group: { of: 0, by: 'items', items: [1, 1, 0] },
    });
    expect(sheet.grid.cell(7, 3)?.value).toBe(23);
  }
});

test('DataPilot addresses and buttons follow source and output moves before an ODS save', async () => {
  const original = await imported(table.replace('table:name="StockSummary"', 'table:name="StockSummary" table:buttons="Summary.A1 Summary.A4 Summary.B3"'));
  const renamed = after(original, renameSheet(original, at('A1'), 'New Stock'));
  const both = after(renamed, renameSheet(renamed, at('A1', 'A1', 1), 'New Summary'));
  const shifted = after(both, insertLines(both, at('A1'), 'rows'));
  const moved = after(shifted, insertLines(shifted, at('A1', 'A1', 1), 'rows'));
  const reopened = await ods.read!(await ods.write!(moved));
  const pivot = reopened.sheets[1]!.pivots![0]!;
  expect(pivot.range).toBe('A4:D9');
  expect(reopened.pivotCaches![pivot.cache!]!.source).toBe("'New Stock'!A2:B5");
  expect(pivot.xml).toContain("table:buttons=\"'New Summary'.A2 'New Summary'.A5 'New Summary'.B4\"");
});

test('a range extending below the data can suppress the blank item and keep its chosen order', async () => {
  const data = createWorkbook({ sheets: [
    { name: 'Stock', rows: [['Item', 'Units'], ['Lime', 7], ['Pear', 12]] },
    { name: 'Summary', rows: [['Item', 'Sum - Units'], ['Pear', 12], ['Lime', 7], ['Total', 19]] },
  ] });
  const book = await imported(`<table:data-pilot-tables>
    <table:data-pilot-table table:name="Totals" table:target-range-address="Summary.A1:Summary.B4" table:show-filter-button="false">
      <table:source-cell-range table:cell-range-address="Stock.A1:Stock.B500"/>
      <table:data-pilot-field table:orientation="row" table:source-field-name="Item"/>
      <table:data-pilot-field table:orientation="data" table:source-field-name="Units" table:function="sum"/>
    </table:data-pilot-table>
  </table:data-pilot-tables>`, data);
  const saved = await xlsx.read!(await xlsx.write!(book));
  const pivot = saved.sheets[1]!.pivots![0]!;
  expect(pivot.fields?.Item?.hidden).toEqual([null]);
  expect(pivot.body?.rows).toEqual([{ items: ['Pear'] }, { items: ['Lime'] }, { kind: 'grand' }]);
});

test('large, filtered or incomplete sources retain the ODF definition without inventing a pivot cache', async () => {
  for (const definition of [
    table.replace('Stock.B4', 'Stock.XFD1048576'),
    table.replace('Stock.B4"/>', 'Stock.B4"><table:filter/></table:source-cell-range>'),
    table.replace('table:name="Pear"', 'table:name="Missing"'),
    table.replace('table:name="Orange"', 'table:name="Green"'),
    table.replace('Summary.D8', 'Summary.D7'),
  ]) {
    const book = await imported(definition);
    expect(book.pivotCaches).toBeUndefined();
    expect(book.sheets[1]!.pivots![0]!.xml).toContain('table:data-pilot-groups');
    expect(book.sheets[1]!.grid.cell(7, 3)?.value).toBe(23);
  }
});
