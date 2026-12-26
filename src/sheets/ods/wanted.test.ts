// What Excel 2021 wants of an .ods where the standard leaves it open or LibreOffice has a way of its own: asked of it with one small
// workbook for each feature (tools/office/features.ts), and taken from what it writes itself. LibreOffice reads all of this too.
import { expect, test } from 'vitest';
import type { Chart } from '../../core/chart/model.ts';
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

// ---- as Excel writes it, where we would not ----

test('a style that is based on none is based on the default one', async () => {
  const styled = createWorkbook({ sheets: [{ name: 'S', cells: { A1: { value: 1, style: 'Own' } } }], styles: { Normal: { format: { font: { size: 14 } } }, Own: { format: { font: { bold: true } } } } });
  const xml = (await xmlOf(styled)).replace(/(<style:style style:name="Own"[^>]*) style:parent-style-name="Default"([^]*?<style:text-properties)[^>]*/, '$1$2 fo:font-weight="bold"');
  expect(xml).toMatch(/<style:style style:name="Own"(?![^>]*parent)/);
  expect((await fods.read!(new TextEncoder().encode(xml))).styles['Own']!.format.font).toMatchObject({ size: 14, bold: true });
});

test('what is printed is said by names, if by nothing else', async () => {
  const range = (name: string, area: string): string => `<table:named-range table:name="${name}" table:base-cell-address="S.$A$1" table:cell-range-address="${area}"/>`;
  const titles = '<table:named-expression table:name="Print_Titles" table:base-cell-address="S.$A$1" table:expression="of:=[S.$A:.$B]~[S.$1:.$2]"/>';
  const xml = (await xmlOf(book({}))).replace('</table:table>', `<table:named-expressions>${range('Print_Area', 'S.$A$1:S.$D$8')}${titles}</table:named-expressions></table:table>`);
  const namesOf = async (text: string): Promise<string[]> => (await fods.read!(new TextEncoder().encode(text))).names.map(({ name, formula }) => `${name} ${formula}`);
  expect(await namesOf(xml)).toEqual(['_xlnm.Print_Area S!$A$1:$D$8', '_xlnm.Print_Titles S!$A:$B,S!$1:$2']);
  expect(await namesOf(xml.replace(/(<table:table table:name="S")/, '$1 table:print-ranges="S.A1:S.B2"'))).toEqual(['_xlnm.Print_Titles S!$A:$B,S!$1:$2', '_xlnm.Print_Area S!$A$1:$B$2']);
});

test('a condition without a formula is none', async () => {
  const xml = (await xmlOf(several)).replaceAll(/style:condition="[^"]*"/g, 'style:condition="of:is-true-formula()"').replace(/<calcext:conditional-formats>[^]*?<\/calcext:conditional-formats>/, '');
  expect((await read(xml)).conditions ?? []).toEqual([]);
});

test('quotes in the items of a list are doubled, whatever Excel forgot', async () => {
  const xml = await xmlOf(book({ validations: [{ ranges: 'A1', type: 'list', formulas: ['"Yes,No"'] }] }));
  const formulaOf = async (items: string): Promise<string | undefined> => (await read(xml.replace(/in-list\([^)]*\)/, `in-list(${items.replaceAll('"', '&quot;')})`))).validations![0]!.formulas[0];
  expect(await formulaOf('"Yes";""May""be"";"é"')).toBe('"Yes,""May""be"",é"');
  expect(await formulaOf('"a ""b""";"c"')).toBe('"a ""b"",c"');
  expect(await formulaOf('[.B1]&"b"')).toBe('B1&"b"');
});

test('raised text of a whole cell is said of the text as well, for a cell of LibreOffice has no such thing', async () => {
  const raised = { font: { script: 'super' } } as const, bold = { text: 'b', props: { bold: true } }, low = { text: 'c', props: { script: 'sub' } } as const;
  const rich = { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'a', props: {} }, bold, low] }] } as const;
  const workbook = book({ cells: { A1: { value: '1', format: raised }, A2: { value: rich, format: raised }, A3: { value: 1, format: raised }, A4: 'plain' }, rows: [] });
  const xml = await xmlOf(workbook), looks = new Map([...xml.matchAll(/<style:style style:name="(T\d+)"[^>]*><style:text-properties[^>]*text-position="(\w+)/g)].map(([, name, how]) => [name, how]));
  const spans = [...xml.matchAll(/<text:span text:style-name="(T\d+)">(\w)</g)].map(([, name, text]) => [text, looks.get(name)]);
  expect(spans).toEqual([['1', 'super'], ['a', 'super'], ['b', 'super'], ['c', 'sub']]);
  const { grid } = await read(xml);
  expect([0, 1, 2, 3].map((row) => grid.cell(row, 0))).toEqual([0, 1, 2, 3].map((row) => workbook.sheets[0]!.grid.cell(row, 0)));
});

test('what only Excel can run is the picture of how it looked last, not the hidden shape that stands for it there', async () => {
  const drawing = { type: 'shape', id: '7', name: 'Button 1', hidden: true, geometry: { preset: 'rect' } } as const, dot = { type: 'image/png', data: new Uint8Array([137, 80, 78, 71]) };
  const { sheets: [sheet], ...rest } = book({}), item = { anchor: { x: 0, y: 0, width: 60, height: 40 }, drawing, image: { type: 'image', media: 'dot' }, control: '<ax:ocx/>' } as const;
  const { drawings } = await read(await xmlOf({ ...rest, media: { dot }, sheets: [{ ...sheet!, drawings: [item] }] }));
  expect(drawings![0]!.drawing).toMatchObject({ type: 'picture', name: 'Button 1' });
  expect(drawings![0]!.drawing.hidden).toBeUndefined();
});

test('the frame of a chart says that it has no line, for LibreOffice draws a blue one where nothing is said', async () => {
  const chart: Chart = {
    plots: [{ type: 'bar', id: 'p', axes: ['x', 'y'] }], series: [{ plot: 'p', index: 0, values: { values: [1, 2] } }],
    axes: [{ id: 'x', type: 'category', position: 'bottom', crosses: 'y' }, { id: 'y', type: 'value', position: 'left', crosses: 'x' }],
  }, { sheets: [sheet], ...rest } = book({ rows: [[1]] });
  const xml = await xmlOf({ ...rest, sheets: [{ ...sheet!, drawings: [{ anchor: { x: 0, y: 0, width: 60, height: 40 }, drawing: { type: 'chart', id: '1', chart } }] }] });
  const name = /<draw:frame[^>]* draw:style-name="(\w+)"/.exec(xml)?.[1];
  expect(new RegExp(`<style:style style:name="${name}" [^>]*><style:graphic-properties[^>]* draw:stroke="none"`).test(xml)).toBe(true);
});
