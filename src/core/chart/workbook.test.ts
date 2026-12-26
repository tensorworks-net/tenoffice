import { expect, test } from 'vitest';
import type { Media } from '../document/document.ts';
import { Package } from '../package/opc.ts';
import { attribute, elements, child } from '../package/xml.ts';
import { insertCategories, newChart, removeCategories, setCells } from './edit/data.ts';
import { addSeries, moveSeries, removeSeries } from './edit/series.ts';
import { edited } from './edit/testing.ts';
import { data, written } from './testing.ts';
import type { Chart } from './model.ts';
import { areaOf, formulaOf } from './areas.ts';
import { WorkbookFile } from './workbook-cells.ts';
import { updateWorkbook, withHidden } from './workbook.ts';

const source = {
  categories: data('a', 'b', 'c'),
  series: [{ name: data('one'), values: data(1, 2, 3) }, { name: data('two'), values: data(4, 5, 6) }, { name: data('three'), values: data(7, 8, 9) }],
};
const sheetOf = (bytes: Uint8Array, rows = 5, columns = 6, name = 'Sheet1'): unknown[][] => {
  const sheet = WorkbookFile.open(bytes).sheet(name)!;
  return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => sheet.get(r, c)));
};
const saved = updateWorkbook(newChart('column', source), undefined);
// The same as if it had been opened from a file, and edited then.
const after = (command: Parameters<typeof edited>[1], from = saved) => updateWorkbook(edited({ ...from.chart, workbook: { media: 'x' } }, command), from.data);

test('places of cells', () => {
  expect(areaOf("'It''s here'!$B$2:$AA$10")).toEqual({ sheet: "It's here", row: 1, column: 1, rows: 9, columns: 26 });
  for (const formula of ['Sheet1!$A$1', "'It''s here'!$B$2:$AA$10", "'A1'!$C$3"]) expect(formulaOf(areaOf(formula)!)).toBe(formula);
  for (const formula of ['(Sheet1!$A$1,Sheet1!$C$1)', 'names', '[1]Sheet1!$A$1', "'[1]Sheet1'!$A$1", undefined]) expect(areaOf(formula)).toBeUndefined();
});

test('a chart that has no workbook gets one', () => {
  expect(sheetOf(saved.data)).toEqual([[null, 'one', 'two', 'three', null, null], ['a', 1, 4, 7, null, null], ['b', 2, 5, 8, null, null], ['c', 3, 6, 9, null, null], Array(6).fill(null)]);
  expect(saved.chart.series[1]).toMatchObject({ name: { formula: 'Sheet1!$C$1' }, categories: { formula: 'Sheet1!$A$2:$A$4' }, values: { formula: 'Sheet1!$C$2:$C$4' } });
});

test('dates and percentages look like that in the cells', () => {
  const { data: bytes } = updateWorkbook(newChart('line', { categories: { values: [45658], format: 'd mmm' }, series: [{ values: { values: [0.5], format: '0%' } }] }), undefined);
  const pack = Package.read(bytes), styles = pack.xml('/xl/styles.xml')!, cells = [...elements(child(pack.xml('/xl/worksheets/sheet1.xml'), 'x:sheetData'), 'x:row')].flatMap((row) => [...elements(row)]);
  const formats = cells.map((cell) => attribute([...elements(child(styles, 'x:cellXfs'))][Number(attribute(cell, 's'))], 'numFmtId'));
  expect(formats).toEqual(['164', '9']);
});

test('what was changed is in the same cells', () => {
  const next = after((document, selection) => setCells(document, selection, 2, 1, [[20]]));
  expect(sheetOf(next.data, 3, 3)).toEqual([[null, 'one', 'two'], ['a', 1, 4], ['b', 20, 5]]);
  expect(next.chart.series.map(({ values }) => values!.formula)).toEqual(['Sheet1!$B$2:$B$4', 'Sheet1!$C$2:$C$4', 'Sheet1!$D$2:$D$4']);
});

test('categories and series come, go and move in the cells too', () => {
  const longer = after((document, selection) => insertCategories(document, selection, 1));
  expect(sheetOf(longer.data, 5, 2)).toEqual([[null, 'one'], ['a', 1], [null, null], ['b', 2], ['c', 3]]);
  expect(longer.chart.series[0]!.values!.formula).toBe('Sheet1!$B$2:$B$5');
  expect(sheetOf(after((document, selection) => removeCategories(document, selection, 0)).data, 4, 2)).toEqual([[null, 'one'], ['b', 2], ['c', 3], [null, null]]);
  expect(sheetOf(after((document, selection) => moveSeries(document, selection, 2, 1, 0)).data, 2, 4)).toEqual([[null, 'three', 'one', 'two'], ['a', 7, 1, 4]]);
  expect(sheetOf(after((document, selection) => addSeries(document, selection, { name: data('new'), values: data(0, 0, 0) }, 1)).data, 2, 5)).toEqual([[null, 'one', 'new', 'two', 'three'], ['a', 1, 0, 4, 7]]);
  const without = after((document, selection) => removeSeries(document, selection, [1]));
  expect(sheetOf(without.data, 2, 4)).toEqual([[null, 'one', 'three', null], ['a', 1, 7, null]]);
  expect(without.chart.series[1]!.values!.formula).toBe('Sheet1!$C$2:$C$4');
});

// A workbook by hand: notes beside the data, a formula, a list.
const byHand = (rows: string, more: (pack: Package) => void = () => undefined, rest = ''): Uint8Array => {
  const pack = Package.read(saved.data);
  pack.set('/xl/worksheets/sheet1.xml', pack.type('/xl/worksheets/sheet1.xml'), `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${rows}</sheetData>${rest}</worksheet>`);
  more(pack);
  return pack.write();
};
const cell = (r: string, value: string | number, f = ''): string => (typeof value === 'number' ? `<c r="${r}" s="0">${f}<v>${value}</v></c>` : `<c r="${r}" t="inlineStr"><is><t>${value}</t></is></c>`);
const table = `<row r="1">${cell('B1', 'one')}${cell('C1', 'two')}${cell('D1', 'three')}${cell('E1', 'a note')}</row><row r="2">${cell('A2', 'a')}${cell('B2', 1)}${cell('C2', 4)}${cell('D2', 7, '<f>B2+6</f>')}</row>`
  + `<row r="3">${cell('A3', 'b')}${cell('B3', 2)}${cell('C3', 5)}${cell('D3', 8, '<f>B3+6</f>')}</row><row r="4">${cell('A4', 'c')}${cell('B4', 3)}${cell('C4', 6)}${cell('D4', 9, '<f>B4+6</f>')}</row>`;

test('what else is on the sheet stays, and formulas whose values were not touched', () => {
  const from = { ...saved, data: byHand(table) };
  const next = after((document, selection) => setCells(document, selection, 1, 3, [[70]]), from), xml = new TextDecoder().decode(Package.read(next.data).data('/xl/worksheets/sheet1.xml'));
  expect(xml).toContain('<f>B3+6</f>');
  expect(xml).not.toContain('<f>B2+6</f>');
  const wider = after((document, selection) => addSeries(document, selection, { name: data('new'), values: data(0, 1, 2) }), from);
  expect(sheetOf(wider.data, 2)).toEqual([[null, 'one', 'two', 'three', 'a note', 'new'], ['a', 1, 4, 7, null, 0]]);
  expect(wider.chart.series[3]!.values!.formula).toBe('Sheet1!$F$2:$F$4');
});

test('data in rows stay in rows', () => {
  const across: Chart = { ...newChart('line', source), series: newChart('line', source).series.map((one, i) => ({
    ...one, name: { ...one.name!, formula: `Sheet1!$A$${i + 2}` }, categories: { ...one.categories!, formula: 'Sheet1!$B$1:$D$1' }, values: { ...one.values!, formula: `Sheet1!$B$${i + 2}:$D$${i + 2}` },
  })) };
  const rows = [['', 'a', 'b', 'c'], ['one', 1, 2, 3], ['two', 4, 5, 6], ['three', 7, 8, 9]].map((row, r) => `<row r="${r + 1}">${row.flatMap((value, c) => (value === '' ? [] : cell(`${'ABCD'[c]}${r + 1}`, value))).join('')}</row>`).join('');
  const next = after((document, selection) => setCells(document, selection, 4, 0, [['d', 10, 11, 12]]), { chart: across, data: byHand(rows), isNew: false });
  expect(sheetOf(next.data, 4, 5)).toEqual([[null, 'a', 'b', 'c', 'd'], ['one', 1, 2, 3, 10], ['two', 4, 5, 6, 11], ['three', 7, 8, 9, 12]]);
  expect(next.chart.series[2]!.values!.formula).toBe('Sheet1!$B$4:$E$4');
});

test('a list on the sheet grows with the data, and is named like its first row', () => {
  const list = '<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="Table1" displayName="Table1" ref="A1:D4" totalsRowShown="0"><autoFilter ref="A1:D4"/><tableColumns count="4"><tableColumn id="1" name=" "/><tableColumn id="2" name="one"/><tableColumn id="3" name="two"/><tableColumn id="4" name="three"/></tableColumns></table>';
  const bytes = byHand(table.replace(cell('E1', 'a note'), ''), (pack) => {
    pack.set('/xl/tables/table1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml', list);
    pack.relate('/xl/worksheets/sheet1.xml', 'table', '/xl/tables/table1.xml', { id: 'rId1' });
  }, '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>');
  const root = (of: Uint8Array) => Package.read(of).xml('/xl/tables/table1.xml');
  const names = (of: Uint8Array): unknown => [...elements(child(root(of), 'x:tableColumns'))].map((column) => attribute(column, 'name'));
  const next = after((document, selection) => setCells(document, selection, 0, 3, [[2024, 'new'], [], [], [], [1, 2]]), { ...saved, data: bytes });
  expect([attribute(root(next.data), 'ref'), attribute(child(root(next.data), 'x:autoFilter'), 'ref'), names(next.data)]).toEqual(['A1:E5', 'A1:E5', [' ', 'one', 'two', '2024', 'new']]);
  expect(sheetOf(next.data, 1, 5)).toEqual([[' ', 'one', 'two', '2024', 'new']]);
  // Two columns of one name cannot be in a list.
  const twice = after((document, selection) => setCells(document, selection, 0, 2, [['one']]), { ...saved, data: bytes });
  expect([root(twice.data), new TextDecoder().decode(Package.read(twice.data).data('/xl/worksheets/sheet1.xml'))]).toEqual([undefined, expect.not.stringContaining('tablePart')]);
});

test('groups of categories, sizes and x values have columns', () => {
  const tree = updateWorkbook(newChart('treemap'), undefined);
  expect(sheetOf(tree.data, 3, 3)).toEqual([[null, null, 'Size'], ['Branch 1', 'Leaf 1', 22], [null, 'Leaf 2', 12]]);
  expect(tree.chart.series[0]!.categories!.formula).toBe('Sheet1!$A$2:$B$7');
  const bubbles = updateWorkbook(newChart('bubble'), undefined);
  expect(sheetOf(bubbles.data, 2, 3)).toEqual([[null, 'Y-Values', null], [0.7, 2.7, 10]]);
});

test('what is no workbook that can be read is replaced', () => {
  const next = updateWorkbook({ ...saved.chart, workbook: { media: 'x', edited: true } }, new Uint8Array([1, 2, 3]));
  expect([next.isNew, sheetOf(next.data, 2, 2)]).toEqual([true, [[null, 'one'], ['a', 1]]]);
});

test('a chart that was edited is written with its workbook', () => {
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', first = written({ chart: newChart('column', source), media: {} }), [id, medium] = Object.entries(first.media)[0]! as [string, Media];
  expect(first.chart.workbook).toEqual({ media: id });
  expect([medium.type, sheetOf(medium.data, 2, 2)]).toEqual([type, [[null, 'one'], ['a', 1]]]);
  const chart = edited(first.chart, (document, selection) => setCells(document, selection, 1, 1, [[100]])), second = written({ chart, media: first.media });
  expect(first.pack.names.filter((name) => name.includes('embeddings'))).toEqual(second.pack.names.filter((name) => name.includes('embeddings')));
  expect(sheetOf(Object.values(second.media)[0]!.data, 2, 2)).toEqual([[null, 'one'], ['a', 100]]);
  expect(second.xml).toContain('<c:f>Sheet1!$B$2:$B$4</c:f>');
});

test('where the cells of the data are empty, what is new does not go there', () => {
  const rows = [[1, 2, 3], [4, 5, 6]].map((values, i) => ({ values: { values, formula: `Sheet1!$A$${i + 1}:$C$${i + 1}` } })), blank = updateWorkbook(newChart('column', { series: [] }), undefined).data;
  const { series } = after((document, selection) => addSeries(document, selection, { name: data('new'), values: data(7, 8, 9) }, 1), { chart: newChart('column', { series: rows }), data: blank, isNew: false }).chart;
  expect(series.map(({ values }) => values!.formula)).toEqual(['Sheet1!$A$1:$C$1', 'Sheet1!$B$3:$D$3', 'Sheet1!$A$2:$C$2']);
});

test('values of hidden categories come from the workbook', () => {
  const { chart, data } = updateWorkbook(newChart('column'), undefined), hidden = [1, 3];
  const read: Chart = { ...chart, hiddenCategories: hidden, series: chart.series.map((one) => ({ ...one, values: { ...one.values!, values: one.values!.values.map((value, i) => (hidden.includes(i) ? null : value)) }, categories: { ...one.categories!, values: one.categories!.values.map((value, i) => (hidden.includes(i) ? null : value)) } })) };
  expect(withHidden(read, data)).toEqual({ ...chart, hiddenCategories: hidden });
  expect(withHidden(read, undefined)).toBe(read);
});

test('a date among names is a name as well while it is hidden', () => {
  const { chart, data } = updateWorkbook(newChart('column', { categories: { values: ['a', 45658, 45659], format: 'm/d/yyyy' }, series: [{ values: { values: [1, 2, 3] } }] }), undefined), [one] = chart.series;
  const read: Chart = { ...chart, hiddenCategories: [1], series: [{ ...one!, categories: { ...one!.categories!, values: ['a', null, '1/2/2025'] } }] };
  expect(withHidden(read, data).series[0]!.categories!.values).toEqual(['a', '1/1/2025', '1/2/2025']);
});

test('a group whose first member is hidden is named there again', () => {
  const { chart, data } = updateWorkbook(newChart('column', { categories: { values: ['a', 'b', 'c'], levels: [['x', null, 'y']] }, series: [{ values: { values: [1, 2, 3] } }] }), undefined), [one] = chart.series;
  const read: Chart = { ...chart, hiddenCategories: [0], series: [{ ...one!, categories: { ...one!.categories!, values: [null, 'b', 'c'], levels: [[null, 'x', 'y']] } }] };
  expect(withHidden(read, data).series[0]!.categories).toEqual(one!.categories);
});
