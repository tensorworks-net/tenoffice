// What Excel 2021 wants of an .ods where the standard leaves it open or LibreOffice has a way of its own: asked of it with one small
// workbook for each feature (tools/office/features.ts), and taken from what it writes itself. LibreOffice reads all of this too.
import { expect, test } from 'vitest';
import { createWorkbook, type NewSheet, type NewWorkbook } from '../index.ts';
import type { Sheet, Workbook } from '../model.ts';
import { fods } from './index.ts';

const book = (sheet: Omit<NewSheet, 'name'>, more: Omit<NewWorkbook, 'sheets'> = {}): Workbook =>
  createWorkbook({ ...more, sheets: [{ name: 'S', rows: [['Name', 'Count'], ['a', 1], ['b', 2]], ...sheet }] });
const xmlOf = async (workbook: Workbook): Promise<string> => new TextDecoder().decode(await fods.write!(workbook));
const read = async (xml: string): Promise<Sheet> => (await fods.read!(new TextEncoder().encode(xml))).sheets[0]!;

const RED = { font: { color: { rgb: 'C00000' } } } as const;
const several = book({
  conditions: [
    { ranges: 'A1:B3', rule: { type: 'cell', operator: 'between', formulas: ['1', '$B$2+1'] }, format: RED },
    { ranges: 'B2:B9', rule: { type: 'text', operator: 'contains', text: 'a' }, format: { font: { bold: true } } },
    { ranges: 'B2:B9', rule: { type: 'scale', stops: [{ at: { type: 'min' }, color: { rgb: 'FF0000' } }, { at: { type: 'max' }, color: { rgb: '00FF00' } }] } },
  ],
});
test('conditions are in the styles of the cells too, for Excel knows no others', async () => {
  const xml = await xmlOf(several), styles = [...xml.matchAll(/<style:style style:name="(ce\d+)"[^>]*>((?:<style:map [^>]*>)+)/g)].map(([, name, maps]) => [name, maps!.match(/condition="[^"]*"/g)]);
  const between = 'condition="of:cell-content-is-between(1,[.$B$2]+1)"', contains = 'condition="of:is-true-formula(NOT(ISERROR(SEARCH(&quot;a&quot;;[.B2]))))"';
  expect(styles.map(([, maps]) => maps)).toEqual([[between], [between, contains], [contains]]);
  expect(xml).toContain('style:apply-style-name="ConditionalStyle_5f_1" style:base-cell-address="S.A1"');
  // Cells that are not there have them as well
  expect(xml).toContain(`<table:table-row table:style-name="ro1" table:number-rows-repeated="6"><table:table-cell/><table:table-cell table:style-name="${styles[2]![0] as string}"/>`);
  // Where both are, those of LibreOffice count, which say more
  expect((await read(xml)).conditions).toEqual(several.sheets[0]!.conditions);
});

test('conditions as Excel writes them, with the grammar in front', async () => {
  const xml = (await xmlOf(several)).replace(/<calcext:conditional-formats>.*<\/calcext:conditional-formats>/s, '');
  expect((await read(xml)).conditions!.map(({ ranges, rule }) => [ranges, rule.type])).toEqual([['A1:B1 A2:A3', 'cell'], ['B2:B3', 'cell'], ['B2:B3', 'formula'], ['B4:B9', 'formula']]);
});

test('the range of a filter has no name', async () => {
  const xml = await xmlOf(book({ filter: { range: 'A1:B3', columns: { 0: { type: 'values', values: ['a'] } } } }));
  expect(xml).toContain('<table:database-range table:target-range-address="S.A1:S.B3" table:display-filter-buttons="true"><table:filter>');
});

test('two values are two conditions, and more are a set, which only LibreOffice reads', async () => {
  const filterOf = async (columns: NonNullable<Sheet['filter']>['columns']): Promise<string> => /<table:filter>(.*)<\/table:filter>/s.exec(await xmlOf(book({ filter: { range: 'A1:B3', columns: columns! } })))![1]!;
  const two = { type: 'values', values: ['a', 'b'] } as const;
  expect(await filterOf({ 0: two })).toMatch(/^<table:filter-or><table:filter-condition [^>]*table:value="a"[^>]*\/><table:filter-condition [^>]*table:value="b"[^>]*\/><\/table:filter-or>$/);
  expect(await filterOf({ 0: { type: 'values', values: ['a', 'b', 'c'] } })).toContain('<table:filter-set-item table:value="c"/>');
  expect(await filterOf({ 0: two, 1: { type: 'values', values: ['1'] } })).toContain('<table:filter-set-item table:value="b"/>');
});

test('lines are as wide as Excel wants them', async () => {
  const lineOf = async (style: 'thin' | 'medium' | 'thick' | 'dashed' | 'mediumDashed' | 'double'): Promise<string> =>
    /fo:border-top="([^"]*) #/.exec(await xmlOf(book({ rows: [[{ value: 1, format: { borders: { top: { style } } } }]] })))![1]!;
  expect(await Promise.all((['thin', 'medium', 'thick', 'dashed', 'mediumDashed', 'double'] as const).map(lineOf))).toEqual(['0.74pt solid', '2pt solid', '3pt solid', '0.74pt dashed', '2pt dashed', '1.76pt double']);
});

test('days before March 1900 and times below 0 are numbers', async () => {
  const typesOf = async (number: string, date1904 = false): Promise<(string | undefined)[]> => [...(await xmlOf(book({ rows: [[-1.5, 0, 60, 61].map((value) => ({ value, format: { number } }))] }, { calculation: { date1904 } })))
    .matchAll(/<table:table-cell [^>]*office:value-type="(\w+)"/g)].map(([, type]) => type);
  expect(await typesOf('yyyy-mm-dd')).toEqual(['float', 'float', 'float', 'date']);
  expect(await typesOf('yyyy-mm-dd', true)).toEqual(['float', 'date', 'date', 'date']);
  expect(await typesOf('[h]:mm')).toEqual(['float', 'time', 'time', 'time']);
});
