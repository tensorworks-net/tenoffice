// OpenDocument spreadsheets, read and written: one test for each thing that was once wrong or is easily so.
import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { parseXml, elements, type XmlElement } from '../../core/package/xml.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { richText } from '../../core/text/text.ts';
import { createWorkbook } from '../create.ts';
import { Calculation } from '../formula/calculation.ts';
import { GridBuilder } from '../grid.ts';
import type { Cell, RowInfo, Sheet, Workbook } from '../model.ts';
import { xlsx } from '../xlsx/index.ts';
import { fods, ods } from './index.ts';
import { originalCriteria } from './numeric-criteria.ts';
import { calcRanks, originalRanks } from './percent-rank.ts';
import { calcMeasures, originalMeasures } from './units.ts';
import { dateText } from './values.ts';

const NAMESPACES = ['office', 'table', 'text', 'style', 'draw', 'form', 'script', 'config', 'meta'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name === 'draw' ? 'drawing' : name}:1.0"`).join(' ')
  + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"'
  + ' xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"';

interface Parts { readonly table?: string; readonly after?: string; readonly before?: string; readonly styles?: string; readonly automatic?: string; readonly master?: string; readonly settings?: string }

const flat = ({ table = '', after = '', before = '', styles = '', automatic = '', master, settings = '' }: Parts): Uint8Array => new TextEncoder().encode(
  `<office:document ${NAMESPACES} office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">${settings}<office:styles>${styles}</office:styles><office:automatic-styles>${automatic}</office:automatic-styles>${master ? `<office:master-styles>${master}</office:master-styles>` : ''}`
  + `<office:body><office:spreadsheet>${before}<table:table table:name="One">${table}</table:table>${after}</office:spreadsheet></office:body></office:document>`);

const read = async (parts: Parts): Promise<Workbook> => fods.read!(flat(parts));
const again = async (workbook: Workbook): Promise<Workbook> => ods.read!(await ods.write!(workbook));
const cells = (sheet: Sheet | undefined): (readonly [number, number, Cell])[] => [...sheet!.grid.cells()].map(([row, column, cell]) => [row, column, cell]);
const rows = (sheet: Sheet | undefined): (readonly [number, number, RowInfo])[] => [...sheet!.grid.rows()].map(([at, count, info]) => [at, count, info]);
const withGrid = (fill: (grid: GridBuilder) => void, rest: Partial<Sheet> = {}, book: Partial<Workbook> = {}): Workbook => {
  const grid = new GridBuilder();
  fill(grid);
  return { ...createWorkbook(), sheets: [{ ...rest, id: '1', name: 'One', grid: grid.build() }], ...book };
};
const xmlOf = async (workbook: Workbook): Promise<XmlElement> => parseXml(new TextDecoder().decode(await fods.write!(workbook)));
const find = (root: XmlElement, name: string): XmlElement[] => [...elements(root)].flatMap((element) => [...(element.name === name ? [element] : []), ...find(element, name)]);

// ---- cells ----

test('a space at the end is an element, for the standard leaves others out there, and so does Excel', async () => {
  const values = ['a ', richText('b  '), 'c \nd', ' '], workbook = withGrid((grid) => { values.forEach((value, row) => { grid.cell(row, 0, { value }); }); }, { page: { headerFooter: { oddHeader: '&Lleft ' } } });
  const ends = find(await xmlOf(workbook), 'text:p').map(({ children }) => children.at(-1));
  expect(ends.filter((end) => typeof end === 'string' && end.endsWith(' '))).toEqual([]);
  expect(cells((await again(workbook)).sheets[0]).map(([, , { value }]) => value)).toEqual(['a ', 'b  ', 'c \nd', ' ']);
});

test('values of every type', async () => {
  const { sheets: [sheet] } = await read({
    table: `<table:table-row><table:table-cell office:value-type="float" office:value="1.5"><text:p>1,5</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>a<text:s text:c="2"/>b</text:p><text:p>c</text:p></table:table-cell>
      <table:table-cell office:value-type="boolean" office:boolean-value="true"/><table:table-cell office:value-type="percentage" office:value="0.25"/><table:table-cell office:value-type="date" office:date-value="2024-01-02T12:00:00"/>
      <table:table-cell office:value-type="time" office:time-value="PT36H00M00S"/><table:table-cell table:formula="of:=NA()" office:value-type="string" office:string-value="" calcext:value-type="error"><text:p>#N/A</text:p></table:table-cell></table:table-row>`,
  });
  expect(cells(sheet).map(([, , { value }]) => value)).toEqual([1.5, 'a  b\nc', true, 0.25, 45293.5, 1.5, { error: '#N/A' }]);
});

test('Excel keeps numeric caches for partial deleted references but calculates a whole #REF! (fdo#31741)', async () => {
  const formulas = ['[.A#REF!]', '[.#REF!1]', '[#REF!.A1]', '[.A#REF!]+1', 'SUM([.#REF!1:.B2])',
    '[.$A$#REF!]', '[One.A#REF!]', '[.#REF!]', '[.#REF!]+1', 'SUM([.#REF!])', '&quot;[.A#REF!]&quot;'];
  const table = formulas.map((formula, i) =>
    `<table:table-row><table:table-cell table:formula="of:=${formula}" office:value-type="float" office:value="${i ? 55 : 0}"><text:p>#REF!</text:p></table:table-cell></table:table-row>`).join('');
  const original = await read({ table });
  for (const book of [original, await again(original)]) {
    const { grid } = book.sheets[0]!;
    expect(book.externals).toBeUndefined();
    for (let i = 0; i < 7; i++) {
      expect(grid.cell(i, 0)?.value).toBe(i ? 55 : 0);
      expect(grid.cell(i, 0)?.formula).toBeUndefined();
    }
    expect([7, 8, 9, 10].map((i) => grid.cell(i, 0)?.formula)).toEqual(['#REF!', '#REF!+1', 'SUM(#REF!)', '"[.A#REF!]"']);
  }
});

test('bracketed #REF! is a formula even if its cached result is the same error', async () => {
  const original = await read({ table: `<table:table-row>
    <table:table-cell table:formula="of:=[.#REF!]" office:value-type="float" office:value="0"><text:p>#REF!</text:p></table:table-cell>
    <table:table-cell table:formula="of:=#REF!" office:value-type="string" calcext:value-type="error"><text:p>#REF!</text:p></table:table-cell>
  </table:table-row>` });
  for (const book of [original, await again(original)]) {
    const { grid } = book.sheets[0]!;
    expect(grid.cell(0, 0)).toMatchObject({ formula: '#REF!', value: { error: '#REF!' } });
    expect(grid.cell(0, 1)?.formula).toBeUndefined();
    expect(grid.cell(0, 1)?.value).toEqual({ error: '#REF!' });
  }
});

test('Excel reads numeric boolean cells written by Calc as logical values', async () => {
  const values = ['true', '1', '10', '-2', '17.7517604760767', 'false', 'FALSE', '0', '0.0', 'off', '', undefined];
  const table = values.map((value) => `<table:table-cell office:value-type="boolean"${value === undefined ? '' : ` office:boolean-value="${value}"`}/>`).join('');
  const original = await read({ table: `<table:table-row>${table}</table:table-row>` });
  for (const book of [original, await again(original)]) {
    expect(cells(book.sheets[0]).map(([, , cell]) => cell.value)).toEqual([
      true, true, true, true, true, false, false, false, true, true, true, false,
    ]);
  }
});

test('values, formulas and formats are the same after writing', async () => {
  const workbook = withGrid((grid) => {
    grid.cell(0, 0, { value: 1 });
    grid.cell(0, 1, { value: 'two  words' });
    grid.cell(0, 2, { value: false });
    grid.cell(0, 3, { value: { error: '#DIV/0!' }, formula: '1/0' });
    grid.cell(1, 0, { value: 3, formula: 'SUM(A1,$B$1:C$1)*2' });
    grid.cell(1, 1, { value: 45293.25, format: { number: 'yyyy-mm-dd hh:mm' } });
    grid.cell(1, 2, { value: 0.5, format: { number: '0.0%', font: { bold: true, color: { rgb: 'FF0000' } }, fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FFFF00' } }, align: { horizontal: 'center', wrap: true } } });
    grid.cell(4, 0, { value: 6, formula: 'A1:A2*2', array: 'A5:A6' });
    grid.cell(5, 0, { value: 6 });
  });
  const { sheets: [sheet] } = await again(workbook);
  expect(cells(sheet)).toEqual(cells(workbook.sheets[0]));
});

test('Calc comparisons of array results recalculate even when saved with stale answers', async () => {
  const workbook = await read({ table: `<table:table-row>
    <table:table-cell table:formula="of:=COM.MICROSOFT.SEQUENCE(2;1;3;1)" table:number-matrix-rows-spanned="2" table:number-matrix-columns-spanned="1" office:value-type="float" office:value="99"/>
    <table:table-cell table:formula="of:=([.A1]=3)AND([.A2]=4)" office:value-type="boolean" office:boolean-value="false"/>
    </table:table-row><table:table-row>
    <table:table-cell office:value-type="float" office:value="100"/>
    <table:table-cell table:formula="of:=ISERROR(1/0)AND([.A1]=99)" office:value-type="boolean" office:boolean-value="true"/>
    </table:table-row>` });
  for (const book of [workbook, await again(workbook)]) {
    const calc = new Calculation(book, { all: true });
    await calc.finish();
    expect([calc.value(0, 0, 0), calc.value(0, 1, 0)]).toEqual([3, 4]);
    expect([calc.value(0, 0, 1), calc.value(0, 1, 1)]).toEqual([true, false]);
  }
});

test('optional LAMBDA parameters can still be omitted after saving', async () => {
  const workbook = await read({ table: `<table:table-row>
    <table:table-cell table:formula="of:=COM.MICROSOFT.LAMBDA(_xlop.x;IF(COM.MICROSOFT.ISOMITTED(_xlpm.x);12;5))()"/>
    </table:table-row>` });
  for (const book of [workbook, await again(workbook)]) {
    expect(book.sheets[0]!.grid.cell(0, 0)?.formula).toBe('LAMBDA([x],IF(ISOMITTED(x),12,5))()');
    const calc = new Calculation(book, { all: true });
    await calc.finish();
    expect(calc.value(0, 0, 0)).toBe(12);
  }
});

test('a sheet that is read in pieces is the same as one that is read at once', async () => {
  const text = (row: number) => `${row} ${'äß漢😀'.repeat(row % 9)}`, workbook = withGrid((grid) => { for (let row = 0; row < 12_000; row++) { grid.cell(row, 0, { value: text(row) }); grid.cell(row, 1, { value: row / 8 }); } });
  const written = await ods.write!(workbook), size = readZip(written).get('content.xml')!.size, { grid } = (await ods.read!(written)).sheets[0]!;
  expect(size).toBeGreaterThan(2 ** 21);
  expect(Array.from({ length: 12_000 }, (_, row) => row).filter((row) => grid.cell(row, 0)?.value !== text(row) || grid.cell(row, 1)?.value !== row / 8)).toEqual([]);
});

test('text with several looks in one cell', async () => {
  const value = richText([{ type: 'paragraph', props: {}, content: [{ text: 'plain ', props: {} }, { text: 'bold', props: { bold: true } }] }]);
  const { sheets: [sheet] } = await again(withGrid((grid) => grid.cell(0, 0, { value })));
  expect(cells(sheet)[0]![2].value).toMatchObject({ blocks: [{ content: [{ text: 'plain ' }, { text: 'bold', props: { bold: true } }] }] });
});

test('parts of a text have looks that cells do not have, and are links', async () => {
  const looks = { spacing: 5, emphasis: 'dot', caps: 'small', underline: 'words', underlineColor: { rgb: 'FF0000' } } as const;
  const value = richText([{ type: 'paragraph', props: {}, content: [{ text: 'look ', props: looks }, { text: 'here', props: { link: { url: 'https://a.example/' } } }, { text: ' or ', props: {} }, { text: 'there', props: { bold: true, link: { url: 'https://b.example/' } } }] }]);
  const { sheets: [sheet] } = await again(withGrid((grid) => grid.cell(0, 0, { value })));
  expect(cells(sheet)[0]![2].value).toEqual(value);
  expect(sheet!.links).toEqual([{ range: 'A1', link: { url: 'https://a.example/' } }]);
});

test('repeated cells and rows are not written out nor read one by one', async () => {
  const { sheets: [sheet] } = await read({
    table: `<table:table-row><table:table-cell table:number-columns-repeated="3" office:value-type="float" office:value="7"/><table:table-cell table:number-columns-repeated="16381"/></table:table-row>
      <table:table-row table:number-rows-repeated="1048574"><table:table-cell table:number-columns-repeated="16384"/></table:table-row><table:table-row><table:table-cell office:value-type="float" office:value="8"/></table:table-row>`,
  });
  expect(cells(sheet).map(([row, column, { value }]) => [row, column, value])).toEqual([[0, 0, 7], [0, 1, 7], [0, 2, 7], [1048575, 0, 8]]);
  const root = await xmlOf({ ...createWorkbook(), sheets: [sheet!] });
  expect(find(root, 'table:table-row').length).toBe(3);
});

test('explicit formula cells keep the following columns and rows in place in Calc', async () => {
  const book = withGrid((grid) => {
    for (let row = 0; row < 8; row++) for (let column = 0; column < 2; column++) {
      const error = { error: '#N/A' } as const;
      grid.cell(row, column, row < 2 ? { formula: 'ROW()' } : row < 4 ? { formula: '3+4', value: 7 } : { value: row < 6 ? error : 8 });
    }
    for (let row = 0; row < 8; row++) grid.cell(row, 2, { value: 91 });
  });
  const written = find(await xmlOf(book), 'table:table-row');
  expect(written.slice(0, 7).map(({ attributes }) => attributes['table:number-rows-repeated'])).toEqual([...Array(6).fill(undefined), '2']);
  for (const row of written.slice(0, 6)) {
    const placed = find(row, 'table:table-cell');
    for (const cell of placed.slice(0, 2)) {
      expect(cell.attributes['table:number-columns-repeated']).toBeUndefined();
      expect(cell.attributes['table:formula']).toBeTruthy();
    }
    expect(placed[2]?.attributes['office:value']).toBe('91');
  }
  expect(find(written[6]!, 'table:table-cell')[0]?.attributes['table:number-columns-repeated']).toBe('2');
  const saved = await again(book);
  for (let row = 0; row < 8; row++) expect(saved.sheets[0]!.grid.cell(row, 2)?.value).toBe(91);
  expect(cells(saved.sheets[0]).filter(([, , cell]) => cell.formula)).toHaveLength(8);
});

test('cells that repeat without end are cut off with a warning', async () => {
  const warnings: string[] = [];
  const workbook = await fods.read!(flat({ table: '<table:table-row table:number-rows-repeated="1000000"><table:table-cell table:number-columns-repeated="16000" office:value-type="float" office:value="7"/></table:table-row>' }), { onWarning: ({ message }) => warnings.push(message) });
  expect(workbook.sheets[0]!.grid.cell(0, 15_999)).toEqual({ value: 7 });
  expect(warnings).toContain('Cells repeat too often; not all of them are read');
});

test('the look of a column is that of the cells that name none, and a cell can go without it', async () => {
  const bold = { font: { bold: true } }, workbook = withGrid((grid) => {
    grid.columns(1, 1, { format: bold });
    grid.cell(0, 1, { value: 1, format: bold });
    grid.cell(1, 1, { value: 2 });
  });
  const { sheets: [sheet] } = await again(workbook);
  expect(cells(sheet)).toEqual([[0, 1, { value: 1, format: bold }], [1, 1, { value: 2 }]]);
  expect(sheet!.grid.columnInfos.filter(({ info }) => info.format)).toMatchObject([{ at: 1, count: 1, info: { format: bold } }]);
});

test('formulas with sheets, names, whole columns and external books', async () => {
  const formulas = ["'It''s'!A1+One!$B$2", 'SUM(A:A)', 'total*2', "[1]Sheet1!$A$1", 'IF(A1="x;y",{1,2;3,4},"")', '#REF!+1', 'A1:B2 B1:C3'];
  const workbook = withGrid((grid) => formulas.forEach((formula, i) => grid.cell(i, 5, { value: 0, formula })), {}, { names: [{ name: 'total', formula: 'One!$A$1:$A$9' }, { name: 'here', formula: 'SUM(!$A$1:$B$2)' }], externals: [{ target: 'other.xlsx', sheets: [{ name: 'Sheet1', cells: { A1: 5 } }] }] as never });
  const book = await again({ ...workbook, sheets: [...workbook.sheets, { ...workbook.sheets[0]!, id: '2', name: "It's" }] });
  expect(cells(book.sheets[0]).map(([, , { formula }]) => formula)).toEqual(formulas);
  expect(book.names).toEqual([{ name: 'total', formula: 'One!$A$1:$A$9' }, { name: 'here', formula: 'SUM(!$A$1:$B$2)' }]);
  expect(book.externals?.[0]).toMatchObject({ target: 'other.xlsx' });
});

test('a global named range with no sheet follows its caller, and a local definition takes precedence (tdf#113991)', async () => {
  const row = (value: number) => `<table:table-row><table:table-cell office:value-type="float" office:value="${value}"/>
    <table:table-cell table:formula="of:=SUM(here)"/><table:table-cell table:formula="of:=SUM(there)"/>
    <table:table-cell table:formula="of:=SUM(both)"/></table:table-row>`;
  const range = (name: string, area: string) =>
    `<table:named-range table:name="${name}" table:base-cell-address="$Two.$D$8" table:cell-range-address="${area}"/>`;
  const book = await read({
    table: row(3),
    after: `<table:table table:name="Two">${row(9)}<table:named-expressions>${range('both', '$One.$A$1')}</table:named-expressions></table:table>
      <table:named-expressions>${range('here', '.$A$1:.$A$3')}${range('there', '$Two.$A$1')}${range('both', '.$A$1')}</table:named-expressions>`,
  });
  for (const workbook of [book, await again(book)]) {
    expect(workbook.names.find(({ name }) => name === 'here')?.formula).toBe('!$A$1:$A$3');
    const calc = new Calculation(workbook, { all: true });
    await calc.finish();
    expect([1, 2, 3].map((c) => calc.value(0, 0, c))).toEqual([3, 9, 3]);
    expect([1, 2, 3].map((c) => calc.value(1, 0, c))).toEqual([9, 9, 3]);
  }
});

test('a Calc database name includes the header row (AOO#109200)', async () => {
  const text = (value: string) => `<table:table-cell office:value-type="string"><text:p>${value}</text:p></table:table-cell>`;
  const number = (value: number) => `<table:table-cell office:value-type="float" office:value="${value}"/>`;
  const formula = (value: string) => `<table:table-cell table:formula="of:=${value}"/>`;
  const book = await read({
    table: `<table:table-row>${text('X')}${text('Y')}${text('X')}${text('X')}</table:table-row>
      <table:table-row>${number(1)}${number(1)}${number(10)}${formula('[.C2]')}</table:table-row>
      <table:table-row>${number(10)}${number(2)}${formula('DSUM(Data;&quot;Y&quot;;[.C1:.C2])')}${formula('DSUM(Data;&quot;Y&quot;;[.D1:.D2])')}</table:table-row>
      <table:table-row>${number(100)}${number(10000)}${formula('ROWS(data)')}${formula('COM.MICROSOFT.LET(_xlpm.Data;11;_xlpm.Data+1)')}</table:table-row>`,
    after: '<table:database-ranges><table:database-range table:name="Data" table:target-range-address="One.A1:One.B4" table:orientation="column"/></table:database-ranges>',
  });
  for (const workbook of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    expect(workbook.sheets[0]!.grid.cell(2, 2)!.formula).toBe('DSUM(Data[#All],"Y",C1:C2)');
    const calc = new Calculation(workbook, { all: true });
    await calc.finish();
    expect([calc.value(0, 2, 2), calc.value(0, 2, 3), calc.value(0, 3, 2), calc.value(0, 3, 3)]).toEqual([2, 2, 4, 12]);
  }
});

test('merged cells, with what is under them', async () => {
  const { sheets: [sheet] } = await again(withGrid((grid) => { grid.cell(0, 0, { value: 'a' }); grid.cell(3, 1, { value: 'under' }); }, { merges: ['A1:C1', 'A3:B4'] }));
  expect(sheet!.merges).toEqual(['A1:C1', 'A3:B4']);
  expect(cells(sheet).map(([row, column, { value }]) => [row, column, value])).toEqual([[0, 0, 'a'], [3, 1, 'under']]);
});

test('adjacent vertical merges each have a separate starting cell, even with identical values', async () => {
  const merges = ['A1:A2', 'B1:B2', 'C1:C2', 'D1:D2'];
  const book = withGrid((grid) => {
    grid.cell(0, 0, { value: 'same' });
    grid.cell(0, 1, { value: 'same' });
  }, { merges });
  const anchors = find(await xmlOf(book), 'table:table-cell').filter(({ attributes }) => attributes['table:number-rows-spanned'] === '2');
  expect(anchors).toHaveLength(4);
  for (const cell of anchors) expect(cell.attributes['table:number-columns-repeated']).toBeUndefined();
  expect((await again(book)).sheets[0]!.merges).toEqual(merges);
});

test('the lines around merged cells, which Excel has at each edge and ODF at the first cell', async () => {
  const line = { style: 'thin' as const, color: { rgb: '000000' } };
  const { sheets: [sheet] } = await again(withGrid((grid) => {
    grid.cell(0, 0, { value: 'title', format: { borders: { left: line, top: line } } });
    grid.cell(0, 1, { format: { borders: { top: line, right: line } } });
    grid.cell(1, 0, { format: { borders: { left: line, bottom: line } } });
    grid.cell(1, 1, { format: { borders: { right: line, bottom: line } } });
  }, { merges: ['A1:B2'] }));
  expect(sheet!.grid.cell(0, 0)?.format?.borders).toEqual({ left: line, right: line, top: line, bottom: line });
  expect(sheet!.grid.cell(1, 1)?.format?.borders).toEqual({ right: line, bottom: line });
});

test('heights, widths, hidden and grouped rows and columns', async () => {
  const workbook = withGrid((grid) => {
    grid.rows(0, 1, { height: 30, custom: true });
    grid.rows(2, 3, { level: 1, hidden: true });
    grid.rows(5, 1, { collapsed: true });
    grid.columns(1, 2, { hidden: true });
    grid.cell(3, 0, { value: 1 });
  });
  const { sheets: [sheet] } = await again(workbook);
  expect(rows(sheet)).toMatchObject([[0, 1, { height: 30, custom: true }], [2, 3, { level: 1, hidden: true }], [5, 1, { collapsed: true }]]);
  expect(sheet!.grid.columnInfos.filter(({ info }) => info.hidden)).toMatchObject([{ at: 1, count: 2 }]);
});

test('widths are lengths, whatever the default font is', async () => {
  const automatic = '<style:style style:name="co" style:family="table-column"><style:table-column-properties style:column-width="40.01mm"/></style:style>';
  const book = await read({ automatic, table: '<table:table-column table:style-name="co"/>' }), { width } = book.sheets[0]!.grid.column(0)!;
  expect(width! * book.columnUnit!).toBeCloseTo(40.01 / 25.4 * 72, 2);
});

test('pages are fitted by either name of the attribute', async () => {
  for (const prefix of ['style', 'loext']) {
    const page = `<style:page-layout style:name="pm"><style:page-layout-properties ${prefix}:scale-to-X="1" ${prefix}:scale-to-Y="2"/></style:page-layout>`;
    const automatic = `${page}<style:style style:name="ta" style:family="table" style:master-page-name="Default"/>`;
    const text = new TextDecoder().decode(flat({ automatic })).replace('<office:body>', '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm"/></office:master-styles><office:body>')
      .replace('<table:table ', '<table:table table:style-name="ta" ').replace('<office:document ', '<office:document xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" ');
    expect((await fods.read!(new TextEncoder().encode(text))).sheets[0]!.page).toMatchObject({ fitWidth: 1, fitHeight: 2 });
  }
});

// A header in the middle of an area of 40 points, 7 of which are a gap, on a page with margins of 50
const headed = (area: string, scale = '100%'): Uint8Array => new TextEncoder().encode(new TextDecoder().decode(flat({
  automatic: `<style:page-layout style:name="pm"><style:page-layout-properties fo:margin="50pt" style:scale-to="${scale}"/><style:header-style><style:header-footer-properties ${area}/></style:header-style></style:page-layout>`,
})).replace('<office:body>', '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm"><style:header><text:p>Head</text:p></style:header></style:master-page></office:master-styles><office:body>'));

test('headers stand in the middle of areas that grow with them and shrink with the sheet', async () => {
  const margins = async (area: string, scale?: string): Promise<unknown> => { const { sheets } = await fods.read!(headed(area, scale)); return sheets[0]!.page!.margins; };
  expect(await margins('fo:min-height="40pt" fo:margin-bottom="7pt"')).toMatchObject({ header: 60.92, top: 90 });
  expect(await margins('fo:min-height="40pt" fo:margin-bottom="7pt"', '50%')).toMatchObject({ header: 55.46, top: 70 });
  expect(await margins('fo:min-height="0pt" fo:margin-bottom="7pt"')).toMatchObject({ header: 50, top: 68.17 });
});

test('the area of a header is written as it was, or so that its text is where it was', async () => {
  const workbook = await fods.read!(headed('fo:min-height="40pt" fo:margin-bottom="7pt" fo:background-color="#ff0000"')), [before] = workbook.sheets;
  const area = async (book: Workbook): Promise<unknown> => find(await xmlOf(book), 'style:header-footer-properties')[0]!.attributes;
  expect(await area(workbook)).toEqual({ 'fo:min-height': '40pt', 'fo:margin-bottom': '7pt', 'fo:background-color': '#ff0000' });
  const page = { ...before!.page!, margins: { ...before!.page!.margins!, top: 100 } }, moved = { ...workbook, sheets: [{ ...before!, page }] };
  expect(await area(moved)).not.toHaveProperty('fo:background-color');
  expect((await again(moved)).sheets[0]!.page).toMatchObject({ margins: page.margins });
});

test('a control that is not to be printed', async () => {
  const button = (id: string, more: string): string => `<form:button form:id="${id}" form:label="${id}" ${more}/>`, shape = (id: string): string => `<draw:control draw:control="${id}" svg:width="2cm" svg:height="1cm"/>`;
  const { sheets: [sheet] } = await read({ table: `<office:forms><form:form>${button('a', '')}${button('b', 'form:printable="false"')}</form:form></office:forms><table:shapes>${shape('a')}${shape('b')}</table:shapes>` });
  expect(sheet!.drawings!.map(({ printed }) => printed)).toEqual([undefined, false]);
});

test('how many decimals numbers have where nothing else is said', async () => {
  const styles = '<style:default-style style:family="table-cell"><style:table-cell-properties style:decimal-places="2"/></style:default-style>';
  const workbook = await read({ styles, table: '<table:table-row><table:table-cell office:value-type="float" office:value="1.2345"/></table:table-row>' });
  expect(workbook.calculation.decimals).toBe(2);
  expect((await again(workbook)).calculation).toEqual(workbook.calculation);
  expect((await again({ ...workbook, calculation: { mode: 'manual' } })).calculation).toEqual({ mode: 'manual' }); // it counts when it is told to
});

test('open comments are printed where they are', async () => {
  const cell = (display: string): string => `<table:table-row><table:table-cell><office:annotation ${display}><text:p>a</text:p></office:annotation></table:table-cell></table:table-row>`;
  expect((await read({ table: cell('office:display="true"') })).sheets[0]!.page?.comments).toBe('asDisplayed');
  expect((await read({ table: cell('') })).sheets[0]!.page?.comments).toBeUndefined();
});

test('rows with cells keep a height that was set by hand, also where the rest of the sheet has it', async () => {
  const automatic = '<style:style style:name="r" style:family="table-row"><style:table-row-properties style:row-height="12pt" style:use-optimal-row-height="false"/></style:style>';
  const row = (count: number, cell: string): string => `<table:table-row table:style-name="r" table:number-rows-repeated="${count}"><table:table-cell ${cell}/></table:table-row>`;
  const { sheets: [sheet] } = await read({ automatic, table: row(3, 'office:value-type="float" office:value="1"') + row(1048573, '') });
  expect(sheet!.defaults!.rowHeight).toBe(12);
  expect(rows(sheet)).toEqual([[0, 3, { height: 12, custom: true }]]);
});

test('empty headers take no room unless they are said to have some', async () => {
  const topOf = async (area: string): Promise<number | undefined> => {
    const { sheets: [sheet] } = await read({
      table: '', automatic: `<style:page-layout style:name="p"><style:page-layout-properties fo:margin="50pt"/><style:header-style>${area}</style:header-style></style:page-layout>`,
      master: '<style:master-page style:name="Default" style:page-layout-name="p"><style:header/></style:master-page>',
    });
    return sheet!.page!.margins!.top;
  };
  expect(await topOf('')).toBe(50);
  expect(await topOf('<style:header-footer-properties fo:min-height="20pt"/>')).toBeCloseTo(70);
});

test('a sheet that is not to be printed', async () => {
  const { sheets: [sheet] } = await fods.read!(new TextEncoder().encode(new TextDecoder().decode(flat({})).replace('<table:table ', '<table:table table:print="false" ')));
  expect(sheet!.page?.skip).toBe(true);
  expect((await again({ ...createWorkbook(), sheets: [sheet!] })).sheets[0]!.page?.skip).toBe(true);
});

test('the height of the longest stretch of rows is that of the sheet, so that it need not be said a million times', async () => {
  const row = (style: string, count: number): string => `<table:table-row table:style-name="${style}" table:number-rows-repeated="${count}"><table:table-cell/></table:table-row>`;
  const height = (name: string, points: number, isOptimal: boolean): string => `<style:style style:name="${name}" style:family="table-row"><style:table-row-properties style:row-height="${points}pt" style:use-optimal-row-height="${isOptimal}"/></style:style>`;
  const automatic = height('a', 20, true) + height('b', 14, true) + height('c', 15, true) + height('d', 30, false);
  const first = (await read({ automatic, table: row('a', 2) + row('b', 1_048_000) + row('c', 574) })).sheets[0]!, second = (await read({ automatic, table: row('a', 2) + row('d', 1_048_574) })).sheets[0]!;
  expect(first.defaults).toMatchObject({ rowHeight: 14 });
  expect(rows(first)).toEqual([[0, 2, { height: 20 }], [1_048_002, 574, { height: 15 }]]);
  expect(second.defaults).toMatchObject({ rowHeight: 30 });
  expect(rows(second)).toEqual([[0, 2, { height: 20 }]]);
});

// ---- looks ----

test('a named style, by its own name', async () => {
  const styles = { ...createWorkbook().styles, 'Heading 1': { format: { font: { bold: true, size: 20 } } } };
  const book = await again(withGrid((grid) => grid.cell(0, 0, { value: 1, format: { style: 'Heading 1', font: { italic: true } } }), {}, { styles }));
  expect(cells(book.sheets[0])[0]![2].format).toEqual({ style: 'Heading 1', font: { italic: true } });
  expect(book.styles['Heading 1']!.format.font).toMatchObject({ bold: true, size: 20 });
});

test('the thinnest line has no gaps, unless it is dotted', async () => {
  const automatic = ['solid', 'dotted'].map((look) => `<style:style style:name="${look}" style:family="table-cell"><style:table-cell-properties fo:border-top="0.05pt ${look} #000000"/></style:style>`).join('');
  const { sheets: [sheet] } = await read({ automatic, table: '<table:table-row><table:table-cell table:style-name="solid"/><table:table-cell table:style-name="dotted"/></table:table-row>' });
  expect(cells(sheet).map(([, , { format }]) => format?.borders?.top)).toMatchObject([{ style: 'hair', solid: true }, { style: 'hair' }]);
  expect(cells(sheet)[1]![2].format?.borders?.top).not.toHaveProperty('solid');
});

test('the room around the text of a cell, and more of it at its side, which is an indent', async () => {
  const alignOf = async (look: string, side: string) => {
    const book = await read({ automatic: `<style:style style:name="c" style:family="table-cell"><style:table-cell-properties style:text-align-source="fix" ${look}/><style:paragraph-properties fo:text-align="${side}"/></style:style>`,
      table: '<table:table-row><table:table-cell table:style-name="c" office:value-type="string"><text:p>a</text:p></table:table-cell></table:table-row>' });
    const [one, two] = [book, await again(book)].map(({ sheets: [sheet] }) => cells(sheet)[0]![2].format!.align);
    expect(two).toEqual(one);
    return one;
  };
  expect(await alignOf('fo:padding="2pt"', 'start')).toEqual({ horizontal: 'left', padding: 2 });
  expect(await alignOf('fo:padding-top="1pt" fo:padding-bottom="1pt" fo:padding-left="1pt" fo:padding-right="11pt"', 'end')).toEqual({ horizontal: 'right', padding: 1, indent: 1 });
});

test('borders and diagonals', async () => {
  const borders = { left: { style: 'thin', color: { rgb: '00FF00' } }, bottom: { style: 'double', color: { rgb: '000000' } }, diagonal: { style: 'medium', color: { rgb: '0000FF' } }, diagonalDown: true } as const;
  const { sheets: [sheet] } = await again(withGrid((grid) => grid.cell(0, 0, { format: { borders } })));
  expect(cells(sheet)[0]![2].format!.borders).toMatchObject(borders);
});

// ---- the rest of the sheet ----

test('conditions: those that go on after they were true stand by themselves', async () => {
  const format = { font: { bold: true } }, conditions = [
    { ranges: 'A1:A9', priority: 1, stop: true, format, rule: { type: 'cell', operator: 'greaterThan', formulas: ['B1'] } },
    { ranges: 'A1:A9', priority: 2, format, rule: { type: 'formula', formulas: ['$C1="x"'] } },
    { ranges: 'A1:A9', priority: 3, format, rule: { type: 'top', rank: 3 } },
    { ranges: 'B1:B9', priority: 4, rule: { type: 'scale', stops: [{ at: { type: 'min' }, color: { rgb: 'FF0000' } }, { at: { type: 'percentile', value: '50' }, color: { rgb: 'FFFF00' } }, { at: { type: 'max' }, color: { rgb: '00FF00' } }] } },
  ] as const;
  const workbook = withGrid(() => {}, { conditions }), root = await xmlOf(workbook);
  expect(find(root, 'calcext:conditional-format').map((element) => [...elements(element)].length)).toEqual([2, 1, 1]);
  expect((await again(workbook)).sheets[0]!.conditions).toEqual(conditions);
});

test('a condition says what its style does, also where all cells look like that', async () => {
  const conditions = [{ ranges: 'A1', priority: 1, format: { font: { bold: true } }, rule: { type: 'cell', operator: 'greaterThan', formulas: ['1'] } }] as const;
  const made = withGrid(() => {}, { conditions });
  expect((await again({ ...made, styles: { Normal: { format: { font: { bold: true } }, builtin: 0 } } })).sheets[0]!.conditions).toEqual(conditions);
});

test('the zoom of each sheet holds when the active one shows page breaks', async () => {
  const [sheet] = withGrid(() => {}).sheets, two = (mode?: 'pageBreaks') => ({ ...withGrid(() => {}), sheets: [{ ...sheet!, id: 'a', name: 'A', view: { zoom: 0.8, ...(mode && { mode }) } }, { ...sheet!, id: 'b', name: 'B', view: { zoom: 1.5 } }] });
  for (const mode of [undefined, 'pageBreaks'] as const) expect((await again(two(mode))).sheets.map(({ view }) => view?.zoom)).toEqual([0.8, 1.5]);
});

test('validations', async () => {
  const validations = [
    { ranges: 'A1:A9 C3', type: 'list', formulas: ['"yes,no"'], allowBlank: true },
    { ranges: 'B1:B9', type: 'whole', operator: 'between', formulas: ['1', 'C1'], allowBlank: true, error: { title: 'No', message: 'Between', style: 'warning' }, prompt: { title: 'Say', message: 'A number' } },
  ] as const;
  expect((await again(withGrid(() => {}, { validations }))).sheets[0]!.validations).toMatchObject(validations);
});

test('filters: values, wildcards and comparisons', async () => {
  const filter = { range: 'A1:C9', columns: { 0: { type: 'values', values: ['a', 'b'], blanks: true }, 1: { type: 'custom', conditions: [{ operator: 'equal', value: 'x?*z' }] }, 2: { type: 'custom', and: true, conditions: [{ operator: 'greaterThan', value: '1' }, { operator: 'lessThan', value: '5' }] } } } as const;
  expect((await again(withGrid(() => {}, { filter }))).sheets[0]!.filter).toEqual(filter);
});

test('a name beyond the old grid is distinct from a bracketed reference or an address in text', async () => {
  const original = await read({
    table: `<table:table-row><table:table-cell office:value-type="float" office:value="1"/>
      <table:table-cell table:formula="of:=min1"/><table:table-cell table:formula="of:=[.MIN1]"/>
      <table:table-cell table:formula="of:=INDIRECT(&quot;MIN1&quot;)"/><table:table-cell table:formula="of:=SUM(MIN1:MIN2)"/>
      <table:table-cell table:formula="of:=_MIN1"/><table:table-cell table:formula="of:=One.MIN2"/></table:table-row>
      <table:named-expressions><table:named-expression table:name="MIN2" table:base-cell-address="$One.$A$1" table:expression="of:=MIN1+2"/></table:named-expressions>`,
    after: `<table:named-expressions>
      <table:named-range table:name="MIN1" table:base-cell-address="$One.$A$1" table:cell-range-address="$One.$A$1"/>
      <table:named-expression table:name="_MIN1" table:base-cell-address="$One.$A$1" table:expression="of:=9"/>
      <table:named-expression table:name="next" table:base-cell-address="$One.$A$1" table:expression="of:=OFFSET(MIN1;0;2;;)"/>
      </table:named-expressions>`,
  });
  for (const book of [original, await again(original)]) {
    expect(book.names.find(({ name }) => name === 'next')?.formula).toBe('OFFSET(_MIN1_1,0,2,,)');
    expect(book.sheets[0]!.grid.cell(0, 1)?.formula).toBe('_MIN1_1');
    expect(book.sheets[0]!.grid.cell(0, 2)?.formula).toBe('MIN1');
    expect(book.sheets[0]!.grid.cell(0, 3)?.formula).toBe('INDIRECT("MIN1")');
    const calc = new Calculation(book, { all: true });
    await calc.finish();
    expect([1, 2, 3, 4, 5, 6].map((column) => calc.value(0, 0, column))).toEqual([1, 0, 0, 0, 9, 3]);
  }
});

test('names of the sheet, print area and titles are not said twice', async () => {
  const names = [{ name: '_xlnm.Print_Area', formula: 'One!$A$1:$C$9', sheet: 'sheet1' }, { name: '_xlnm.Print_Titles', formula: 'One!$1:$2', sheet: 'sheet1' }, { name: 'own', formula: 'One!$A$1', sheet: 'sheet1' }];
  const made = withGrid((grid) => grid.cell(0, 0, { value: 1 })), workbook = { ...made, names, sheets: [{ ...made.sheets[0]!, id: 'sheet1' }] };
  expect((await again(workbook)).names).toEqual(expect.arrayContaining(names));
  expect(find(await xmlOf(workbook), 'table:named-range').map(({ attributes }) => attributes['table:name'])).toEqual(['own']);
});

test('the page: size, margins, breaks, header with its fields', async () => {
  const page = { paper: 9, landscape: true, margins: { left: 36, right: 36, top: 72, bottom: 72, header: 30, footer: 30 }, rowBreaks: [4], headerFooter: { oddHeader: '&L&A&CPage &P of &N&R&Z&F', oddFooter: '&C&D' } } as const;
  expect((await again(withGrid((grid) => grid.cell(6, 0, { value: 1 }), { page }))).sheets[0]!.page).toMatchObject(page);
});

test('a comment and its answers stay a thread, with the people who wrote them, and are a note for those who know none', async () => {
  const comments = [
    { id: '{A}', cell: 'B2', author: '{1}', date: '2026-03-01T10:00:00.00', text: richText('Why?'), threaded: true, resolved: true },
    { id: '{B}', cell: 'B2', author: '{2}', date: '2026-03-01T11:00:00.00', text: richText('Because'), threaded: true, parent: '{A}' },
  ], book = withGrid((grid) => grid.cell(0, 0, { value: 1 }), { comments }, { people: { '{1}': 'Ann', '{2}': 'Bob' } });
  const { sheets: [sheet], people } = await again(book);
  expect(sheet!.comments).toEqual(comments);
  expect(people).toEqual({ '{1}': 'Ann', '{2}': 'Bob' });
  expect(new TextDecoder().decode(await fods.write!(book)).replace(/<[^>]*>/g, '|')).toMatch(/Why\?\|+Bob:\|+Because/);
});

test('a link to a sheet whose name has spaces', async () => {
  const links = [{ range: 'A1', link: { anchor: "'Kept lists'!B2" } }];
  expect((await again(withGrid((grid) => grid.cell(0, 0, { value: 'here' }), { links }))).sheets[0]!.links).toMatchObject(links);
});

test('what the format has no way to say is told', async () => {
  const table = { id: '1', name: 'T', range: 'A1:B3', totals: true, columns: [{ name: 'a' }, { name: 'b', totalsFunction: 'sum' }], style: { name: 'TableStyleLight9' } };
  const book = withGrid((grid) => grid.cell(0, 0, { value: 'a', format: { fill: { type: 'pattern', pattern: 'lightGrid', color: { rgb: 'FF0000' } } } }), {
    tables: [table], protection: { allowed: ['sort', 'insertRows'], extra: '<x:sheetProtection hashValue="x"/>' },
  }, { names: [{ name: 'n', formula: 'One!$A$1', comment: 'what it is' }] });
  const told: string[] = [];
  await ods.write!(book, { onWarning: ({ message, where = '' }) => { told.push(`${where}: ${message.split(' ').slice(0, 5).join(' ')}`); } });
  expect(told.sort()).toEqual([
    ': Comments of defined names cannot', ': Patterns behind cells become the', 'One: Some of what the protection', 'One: The formulas of whole table', 'One: The password of the protection', 'One: The styles of tables with',
  ]);
  told.length = 0;
  await ods.write!(withGrid((grid) => grid.cell(0, 0, { value: 'a' }), { protection: { allowed: ['insertRows'] } }), { onWarning: ({ message }) => { told.push(message); } });
  expect(told).toEqual([]);
});

test('charts in cells, with what they mark', async () => {
  const sparklines = [{ type: 'line' as const, lines: [{ source: 'One!B1:D1', cell: 'A1' }], show: ['markers', 'high', 'axis'] as const, empty: 'gap' as const }];
  expect((await again(withGrid((grid) => grid.cell(0, 1, { value: 1 }), { sparklines }))).sheets[0]!.sparklines).toMatchObject(sparklines);
});

test('drawings that are not sized with the cells, or do not move with them', async () => {
  const anchor = { from: { cell: 'B2', dx: 0, dy: 0 }, to: { cell: 'C4', dx: 0, dy: 0 } }, shape = (id: string): Drawing => ({ type: 'shape', id, geometry: { preset: 'rect' } });
  const drawings = [{ anchor, drawing: shape('1') }, { anchor, drawing: shape('2'), move: 'oneCell' as const }, { anchor, drawing: shape('3'), move: 'absolute' as const }];
  const back = (await again(withGrid((grid) => grid.cell(0, 0, { value: 1 }), { drawings }))).sheets[0]!.drawings!.map((one) => Object.keys(one.anchor));
  expect(back).toEqual([['from', 'to'], ['from', 'width', 'height'], ['x', 'y', 'width', 'height']]);
});

test('a picture that is the value of a cell lies over it', async () => {
  const media = { m: { type: 'image/png', data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) } };
  const { sheets: [sheet] } = await again(withGrid((grid) => grid.cell(1, 1, { value: { error: '#VALUE!' }, picture: { media: 'm', text: 'A cat', size: { width: 20, height: 10 } } }), {}, { media }));
  expect(sheet!.grid.cell(1, 1)?.value).toBeUndefined();
  expect(sheet!.drawings).toMatchObject([{ anchor: { from: { cell: 'B2', dy: 5 }, width: 20, height: 10 }, drawing: { type: 'picture', description: 'A cat' } }]);
});

test('text in the middle of several cells is told, for it has only its own', async () => {
  const told: string[] = [];
  await ods.write!(withGrid((grid) => grid.cell(0, 0, { value: 'a', format: { align: { horizontal: 'centerContinuous' } } })), { onWarning: ({ message }) => { told.push(message); } });
  expect(told).toEqual(['Text in the middle of several cells is written in the middle of its own']);
});

test('that a comment has colors of its own is said, for they are not kept', async () => {
  const style = (name: string, look: string): string => `<style:style style:name="${name}" style:family="graphic"><style:graphic-properties ${look}/></style:style>`, note = (name: string): string => `<table:table-cell><office:annotation draw:style-name="${name}"><text:p>a</text:p></office:annotation></table:table-cell>`;
  const said = async (look: string): Promise<number> => {
    let count = 0;
    await fods.read!(flat({ automatic: style('n', look), table: `<table:table-row>${note('n')}${note('n')}</table:table-row>` }), { onWarning: () => { count++; } });
    return count;
  };
  expect([await said('draw:fill-color="#ffffe1"'), await said(''), await said('draw:fill="solid" draw:fill-color="#33cccc"'), await said('draw:fill="gradient"')]).toEqual([0, 0, 1, 1]);
});

test('the links of cells without a text are in their style, where LibreOffice looks for them', async () => {
  const link = (name: string) => ({ url: `https://example.com/${name}` }), links = [{ range: 'A1', link: link('empty') }, { range: 'B1:B4', link: { ...link('b'), tooltip: 'Go' } }, { range: 'D2:E3', link: link('joined') }, { range: 'G1', link: { anchor: 'One!A1' } }];
  const start = withGrid((grid) => { for (const [i, cell] of ([{ value: 'here' }, { value: 1 }, { value: 'x', formula: '"x"' }, { value: true, format: { font: { bold: true } } }] as const).entries()) grid.cell(i, 1, cell); }, { links, merges: ['D2:E3'] });
  const { sheets: [sheet] } = await again(start);
  expect([sheet!.grid.cell(0, 0)?.value, sheet!.grid.cell(3, 1)?.format?.font?.bold]).toEqual([undefined, true]);
  expect([...sheet!.links!].sort((a, b) => (a.range < b.range ? -1 : 1))).toEqual([links[0], { range: 'B1', link: links[1]!.link }, { range: 'B2:B3', link: links[1]!.link }, { range: 'B4', link: links[1]!.link }, { range: 'D2', link: link('joined') }, links[3]]);
  const root = await xmlOf(start), linked = JSON.stringify(root).match(/"text:a"/g);
  expect(linked).toHaveLength(1);
});

test('comments, links, frozen panes', async () => {
  const rest = {
    comments: [{ id: '1', cell: 'B2', author: 'Ann', date: '2024-01-02T03:04:05', text: richText('Look\nhere') }], links: [{ range: 'A1', link: { url: 'https://example.com/?a=1&b=2' } }], view: { frozenRows: 1, frozenColumns: 2, zoom: 1.5, gridLines: false },
  };
  const { sheets: [sheet] } = await again(withGrid((grid) => grid.cell(0, 0, { value: 'here' }), rest));
  expect(sheet!.comments).toMatchObject([{ cell: 'B2', author: 'Ann', date: '2024-01-02T03:04:05', text: { blocks: [{ content: [{ text: 'Look' }] }, { content: [{ text: 'here' }] }] } }]);
  expect(sheet!.links).toMatchObject(rest.links);
  expect(sheet!.view).toMatchObject(rest.view);
});

test('a drawing stays at its cells', async () => {
  const drawings = [{ anchor: { from: { cell: 'B2', dx: 2, dy: 3 }, to: { cell: 'D5', dx: 5, dy: 6 } }, drawing: { id: '1', type: 'shape', name: 'Box', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } } }] as const;
  const { sheets: [sheet] } = await again(withGrid(() => {}, { drawings }));
  expect(sheet!.drawings).toMatchObject([{ anchor: drawings[0].anchor, drawing: { type: 'shape', name: 'Box', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } } }]);
});

test('a truth value that is saved as the number of its formula', async () => {
  const cell = (formula: string, value: number): string => `<table:table-cell table:formula="of:=${formula}" office:value-type="float" office:value="${value}"/>`;
  const { sheets: [sheet] } = await read({ table: `<table:table-row>${cell('TRUE()', 1)}${cell('FALSE()', 0)}${cell('N(TRUE())', 1)}</table:table-row>` });
  expect(cells(sheet!).map(([, , { value }]) => value)).toEqual([true, false, 1]);
});

test('the program\'s own names in formulas of older files', async () => {
  const { sheets: [sheet] } = await read({ table: '<table:table-row><table:table-cell table:formula="oooc:=SUM([.A2:.B3];[$Two.A1])" office:value-type="float" office:value="1"/><table:table-cell table:formula="msoxl:=SUM(A2:B3,1)" office:value-type="float" office:value="1"/></table:table-row>' });
  expect(cells(sheet).map(([, , { formula }]) => formula)).toEqual(['SUM(A2:B3,Two!A1)', 'SUM(A2:B3,1)']);
});

// ---- the file ----

test('the type comes first in the package, as it is', async () => {
  const data = await ods.write!(createWorkbook()), name = new TextDecoder().decode(data.subarray(30, 38)), type = new TextDecoder().decode(data.subarray(38, 84));
  expect([name, type]).toEqual(['mimetype', 'application/vnd.oasis.opendocument.spreadsheet']);
});

test('broken settings are warned about, and the rest is there', async () => {
  const files = readZip(await ods.write!(withGrid((grid) => grid.cell(0, 0, { value: 1 })))), warnings: string[] = [];
  const broken = writeZip([...files.values()].map((entry) => ({ name: entry.name, data: entry.name === 'settings.xml' ? new TextEncoder().encode('<office:document-settings') : entry.read() })));
  const { sheets: [sheet] } = await ods.read!(broken, { onWarning: ({ message }) => warnings.push(message) });
  expect(cells(sheet)).toEqual([[0, 0, { value: 1 }]]);
  expect(warnings.length).toBe(1);
});

test('a password', async () => {
  const data = await ods.write!(withGrid((grid) => grid.cell(0, 0, { value: 'secret' })), { password: 'pass' });
  await expect(ods.read!(data)).rejects.toMatchObject({ reason: 'password' });
  expect(cells((await ods.read!(data, { password: 'pass' })).sheets[0])[0]![2].value).toBe('secret');
}, 20_000);

test('connectors stay joined to their shapes', async () => {
  const frame = { x: 10, y: 10, width: 50, height: 30 }, anchor = (at: number) => ({ type: 'absolute', x: at, y: 10, width: 50, height: 30 }) as const;
  const shape = (id: string): Drawing => ({ type: 'shape', id, frame, geometry: { preset: 'rect' } }), line: Drawing = { type: 'shape', id: '9', frame, geometry: { preset: 'straightConnector1' }, connector: { start: { shape: '4', site: 3 }, end: { shape: 'other', site: 1 } } };
  const start = withGrid(() => {}, { drawings: [{ anchor: anchor(200), drawing: line }, { anchor: anchor(10), drawing: shape('4') }, { anchor: anchor(400), drawing: shape('other') }] });
  const [joint, first, second] = (await again(await again(start))).sheets[0]!.drawings!.map(({ drawing }) => drawing);
  expect(joint).toMatchObject({ connector: { start: { shape: first!.id, site: 3 }, end: { shape: second!.id, site: 1 } } });
});

test('declared Calc labels are independent of defined names, quoted text and quoted sheet references', async () => {
  const workbook = await read({
    before: `<table:calculation-settings table:automatic-find-labels="false"/>
      <table:label-ranges>
        <table:label-range table:label-cell-range-address="One.B1:One.C1" table:data-cell-range-address="One.B2:One.C3" table:orientation="column"/>
        <table:label-range table:label-cell-range-address="One.A2:One.A3" table:data-cell-range-address="One.B2:One.C3" table:orientation="row"/>
      </table:label-ranges>`,
    table: `<table:table-row><table:table-cell/><table:table-cell office:value-type="string"><text:p>Rate</text:p></table:table-cell>
      <table:table-cell office:value-type="string"><text:p>Jim's sales</text:p></table:table-cell></table:table-row>
      <table:table-row><table:table-cell office:value-type="string"><text:p>NY</text:p></table:table-cell>
        <table:table-cell office:value-type="float" office:value="4"/><table:table-cell office:value-type="float" office:value="7"/>
        <table:table-cell table:formula="of:='Jim''s sales'!!'NY'"/></table:table-row>
      <table:table-row><table:table-cell office:value-type="string"><text:p>CA</text:p></table:table-cell>
        <table:table-cell office:value-type="float" office:value="5"/><table:table-cell office:value-type="float" office:value="8"/>
        <table:table-cell table:formula="of:='rate'+Rate"/></table:table-row>
      <table:table-row><table:table-cell table:formula="of:=SUM('Rate')"/><table:table-cell table:formula="of:=SUM('CA')"/>
        <table:table-cell table:formula="of:=&quot;'NY'&quot;"/><table:table-cell table:formula="of:=[$'Jim''s sales'.A1]"/></table:table-row>`,
    after: `<table:table table:name="Jim's sales"><table:table-row><table:table-cell office:value-type="float" office:value="19"/></table:table-row></table:table>
      <table:named-expressions><table:named-expression table:name="Rate" table:base-cell-address="$One.$A$1" table:expression="of:=100"/></table:named-expressions>`,
  });
  for (const book of [workbook, await again(workbook)]) {
    const calc = new Calculation(book, { all: true });
    await calc.finish();
    expect([calc.value(0, 1, 3), calc.value(0, 2, 3)]).toEqual([7, 105]);
    expect([0, 1, 2, 3].map((c) => calc.value(0, 3, c))).toEqual([9, 13, "'NY'", 19]);
    expect(book.sheets[0]!.grid.cell(2, 3)?.formula).toBe('B$3+Rate');
  }
});

test('automatic headings resolve after the grid is read and stop before their own totals', async () => {
  const table = `<table:table-row><table:table-cell office:value-type="string"><text:p>First</text:p></table:table-cell>
      <table:table-cell office:value-type="string"><text:p>Second</text:p></table:table-cell></table:table-row>
    <table:table-row><table:table-cell office:value-type="float" office:value="2"/><table:table-cell office:value-type="float" office:value="6"/>
      <table:table-cell table:formula="of:='First'*'Second'"/></table:table-row>
    <table:table-row><table:table-cell table:formula="of:=SUM('First')"/><table:table-cell table:formula="of:=INDEX('Prices';1;2)"/></table:table-row>
    <table:table-row><table:table-cell office:value-type="string"><text:p>Prices</text:p></table:table-cell>
      <table:table-cell office:value-type="float" office:value="10"/><table:table-cell office:value-type="float" office:value="20"/></table:table-row>`;
  const book = await read({ table });
  const calc = new Calculation(book, { all: true });
  await calc.finish();
  expect([calc.value(0, 1, 2), calc.value(0, 2, 0), calc.value(0, 2, 1)]).toEqual([12, 2, 20]);
  const disabled = await read({ table, before: '<table:calculation-settings table:automatic-find-labels="false"/>' });
  expect(disabled.sheets[0]!.grid.cell(1, 2)?.formula).toBe("'First'*'Second'");
});

test('Calc DATE, DATEVALUE and nested date parts retain their results through ODS and XLSX', async () => {
  const formulas = [
    'DATE(0;2;29)', 'DATE(30;1;1)', 'DATE(100;1;1)', 'DATE(;1;1)', 'DATE(1900;2;29)', 'DATE(1899;12;29)',
    'YEAR(DATE(1899;12;31))', 'DAY(DATE(1900;2;28))', 'DAY(DATE(1900;2;29))', 'YEAR(DATE(10000;1;1))',
    'DATEVALUE("1899-12-29")', 'VALUE("1900-02-29")', 'DATEVALUE("1582-10-04")', 'DATEVALUE("1582-10-05")',
    'DATEVALUE("1500-02-29")', 'VALUE("1899-12-29 12:00")', '"DATE(1900;1;1)"',
  ];
  const table = '<table:table-row>' + formulas.map((formula) =>
    `<table:table-cell table:formula="of:=${formula.replaceAll('"', '&quot;')}"/>`).join('') + '</table:table-row>';
  for (const mac of [false, true]) {
    const before = mac ? '<table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings>' : '';
    const original = await read({ table, before }), odf = await again(original);
    const shift = mac ? 1462 : 0, error = { error: '#VALUE!' };
    const expected = [
      36585 - shift, 10959 - shift, error, error, 61 - shift, -1 - shift, 1899, 28, 1, 10000,
      -1 - shift, error, -115859 - shift, error, -146027 - shift, -0.5 - shift, 'DATE(1900;1;1)',
    ];
    for (const book of [original, odf, await xlsx.read!(await xlsx.write!(odf))]) {
      const calc = new Calculation(book, { all: true });
      await calc.finish();
      expect(formulas.map((_, i) => calc.value(0, 0, i))).toEqual(expected);
      expect(formulas.every((_, i) => book.sheets[0]!.grid.cell(0, i)?.formula)).toBe(true);
    }
  }
});

test('early Calc dates can refer to a later sheet or defined name and keep working after the date changes', async () => {
  const original = await read({
    table: `<table:table-row>
      <table:table-cell table:formula="of:=YEAR([Data.A1])"/>
      <table:table-cell table:formula="of:=MONTH(Birth)"/>
      <table:table-cell table:formula="of:=DAY([Data.A1])"/>
      <table:table-cell table:formula="of:=HOUR([Data.A1])"/>
      <table:table-cell table:formula="of:=YEAR([Data.B1])"/>
      <table:table-cell table:formula="of:=YEAR(RAND())"/>
      <table:table-cell table:formula="of:=&quot;YEAR(-1)&quot;"/>
      </table:table-row>`,
    after: `<table:table table:name="Data"><table:table-row>
      <table:table-cell office:value-type="date" office:date-value="0999-08-20T03:12:30"/>
      <table:table-cell office:value-type="date" office:date-value="2026-12-31"/>
      </table:table-row></table:table>
      <table:named-expressions><table:named-range table:name="Birth" table:cell-range-address="$Data.$A$1" table:base-cell-address="$One.$A$1"/></table:named-expressions>`,
  });
  for (const book of [original, await again(original)]) {
    const { grid } = book.sheets[0]!;
    expect([4, 5, 6].map((column) => grid.cell(0, column)?.formula)).toEqual(['YEAR(Data!B1)', 'YEAR(RAND())', '"YEAR(-1)"']);
    const data = book.sheets[1]!;
    for (const [serial, expected] of [
      [undefined, [999, 8, 20, 3]], [-693594, [-1, 12, 31, 0]], [1.5, [1899, 12, 31, 12]], [60.25, [1900, 2, 28, 6]],
      [61, [1900, 3, 1, 0]], [36585.5, [2000, 2, 29, 12]], [2958465, [9999, 12, 31, 0]],
    ] as const) {
      const grid = serial === undefined ? data.grid : data.grid.edited({ cells: [[0, 0, { value: serial }]] });
      const calc = new Calculation({ ...book, sheets: [book.sheets[0]!, { ...data, grid }] }, { all: true });
      await calc.finish();
      expect([0, 1, 2, 3].map((column) => calc.value(0, 0, column))).toEqual(expected);
    }
  }
});

test('Calc lookup keys follow the type of a logical row or column, leaving mixed lines and approximate searches alone', async () => {
  const formulas = [
    'MATCH(0;[.A1:.A2];0)', 'MATCH(1;OFFSET([.A1];0;0;2;1);0)', 'VLOOKUP(1;[.A1:.B2];2;0)',
    'MATCH(FALSE();[.B1:.B2];0)', 'MATCH(0;[.C1:.C2];0)', 'MATCH(0;[.A1:.A2])',
    'MATCH(0;OFFSET([.A1];0;1;2;1);0)', 'HLOOKUP(0;[.A4:.B5];2;FALSE())',
  ];
  const book = await read({
    table: `<table:table-row>
        <table:table-cell table:formula="of:=FALSE()" office:value-type="float" office:value="0"/>
        <table:table-cell office:value-type="float" office:value="0"/>
        <table:table-cell office:value-type="boolean" office:boolean-value="false"/>
      </table:table-row>
      <table:table-row>
        <table:table-cell table:formula="of:=[.B2]&gt;0"/>
        <table:table-cell office:value-type="float" office:value="2"/>
        <table:table-cell office:value-type="float" office:value="0"/>
      </table:table-row><table:table-row/>
      <table:table-row><table:table-cell table:formula="of:=FALSE()"/><table:table-cell table:formula="of:=TRUE()"/></table:table-row>
      <table:table-row/><table:table-row><table:table-cell table:number-columns-repeated="3"/>
        ${formulas.map((f) => '<table:table-cell table:formula="of:=' + f + '"/>').join('')}
      </table:table-row>`,
  });
  for (const source of [book, await again(book)]) {
    const { grid } = source.sheets[0]!;
    expect(formulas.map((_, i) => grid.cell(5, i + 3)?.formula)).toEqual([
      'MATCH(FALSE(),A1:A2,0)', 'MATCH(TRUE(),OFFSET(A1,0,0,2,1),0)', 'VLOOKUP(TRUE(),A1:B2,2,0)',
      'MATCH(0,B1:B2,0)', 'MATCH(0,C1:C2,0)', 'MATCH(0,A1:A2)',
      'MATCH(0,OFFSET(A1,0,1,2,1),0)', 'HLOOKUP(FALSE(),A4:B5,2,FALSE())',
    ]);
  }
});

test('signed OpenDocument dates have no year zero (tdf#145587)', async () => {
  const dates = ['-0004-12-31', '-0003-01-01', '-0001-02-29', '-0001-12-29', '-0001-12-31T12:00:00', '0001-01-01'];
  const values = [-694690, -694689, -693900, -693596, -693593.5, -693593];
  const table = '<table:table-row>' + dates.map((d) => `<table:table-cell office:value-type="date" office:date-value="${d}"/>`).join('') + '</table:table-row>';
  for (const date1904 of [false, true]) {
    const before = date1904 ? '<table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings>' : '';
    const book = await read({ before, table });
    const expected = values.map((value) => value - (date1904 ? 1462 : 0));
    for (const document of [book, await again(book), await xlsx.read!(await xlsx.write!(book))])
      expect(cells(document.sheets[0]).map(([, , cell]) => cell.value)).toEqual(expected);
    expect(expected.map((serial) => dateText(serial, date1904))).toEqual(dates);
  }
});

test('LOOKUP distinguishes a blank key and a blank result from numeric zero across conversions', async () => {
  const cell = (formula: string) => `<table:table-cell table:formula="of:=${formula.replaceAll('"', '&quot;')}"/>`;
  const table = '<table:table-row><table:table-cell office:value-type="float" office:value="1"/><table:table-cell/>'
    + cell('LOOKUP(1;[.A1:.A2];[.B1:.B2])') + cell('[.C1]=""') + cell('LOOKUP([.B1];{0|1|2})')
    + cell('LOOKUP(3;{1|2|3|||};{11|12|13|||})') + cell('COUNTA({1||3})') + '</table:table-row>'
    + '<table:table-row><table:table-cell office:value-type="float" office:value="2"/><table:table-cell office:value-type="float" office:value="0"/>'
    + cell('LOOKUP(2;[.A1:.A2];[.B1:.B2])') + cell('[.C2]=""') + cell('LOOKUP([.B2];{0|1|2})')
    + cell('INDEX({1||3};2)') + cell('COUNTBLANK({1||3})') + '</table:table-row>';
  const book = await read({ table });
  for (const doc of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(doc);
    await calc.finish();
    const row = (r: number) => [2, 3, 4, 5, 6].map((column) => calc.value(0, r, column));
    expect(row(0)).toEqual([0, true, { error: '#N/A' }, 13, 2]);
    expect(row(1)).toEqual([0, false, 0, '', 1]);
  }
});

test('an omitted matrix entry counts as zero and as empty text, unlike a literal zero', async () => {
  const matrix = (source: string) => `<table:table-cell table:number-matrix-columns-spanned="1" table:number-matrix-rows-spanned="3" table:formula="of:={${source}}"/>`;
  const count = (formula: string) => `<table:table-cell table:formula="of:=${formula.replaceAll('"', '&quot;')}"/>`;
  const table = '<table:table-row>' + matrix('||') + matrix('0|0|0')
    + count('COUNTIF([.$A$1:.$A$3];0)') + count('COUNTIF([.$A$1:.$A$3];"")') + count('COUNTIFS([.A1:.A3];"")')
    + count('COUNTIF([.B1:.B3];"")') + count('COUNTBLANK([.A1:.A3])') + '</table:table-row>'
    + '<table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="2"/></table:table-row>';
  const book = await read({ table });
  for (const doc of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(doc);
    await calc.finish();
    expect([0, 1, 2, 3, 4, 5, 6].map((column) => calc.value(0, 0, column))).toEqual([0, 0, 3, 3, 3, 0, 0]);
  }
});

// Generated Calc controls. The exported XLSX formulas were also recalculated in Excel.
async function checkCounts(
  data: (string | number | null)[], formulas: string[], expected: number[], settings = '', matrix = false,
): Promise<void> {
  const cell = (value: string | number | null | undefined, array = false): string => {
    if (value == null) return '<table:table-cell/>';
    if (typeof value === 'number') return `<table:table-cell office:value-type="float" office:value="${value}"/>`;
    if (!value.startsWith('=')) return `<table:table-cell office:value-type="string" office:string-value="${value}"/>`;
    const span = array ? 'table:number-matrix-columns-spanned="1" table:number-matrix-rows-spanned="1"' : '';
    return `<table:table-cell ${span} table:formula="of:${value.replaceAll('"', '&quot;').replaceAll('<', '&lt;')}"/>`;
  };
  const table = Array.from({ length: Math.max(data.length, formulas.length) }, (_, row) =>
    `<table:table-row>${cell(data[row])}${cell(formulas[row], matrix)}</table:table-row>`).join('');
  const book = await read({ table, before: `<table:calculation-settings ${settings}/>` });
  for (const doc of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(doc, { all: true });
    await calc.finish();
    expect(formulas.map((_, row) => calc.value(0, row, 1))).toEqual(expected);
  }
}

test('Calc SEARCH alternatives choose the earliest occurrence and preserve source errors', async () => {
  const data = ['BARx foo', 'zzfoo', 'barxxFOO', 'no match', '=1/0', 'foo|bar'];
  const find = '=SEARCH("foo|bar";[.A1])';
  await checkCounts(data, [
    find, '=SEARCHB("foo|bar";[.A2])', '=SEARCH("foo|bar";[.A3];3)',
    '=IFERROR(SEARCH("foo|bar";[.A4]);0)', '=ERROR.TYPE(SEARCH("foo|bar";[.A5]))',
  ], [1, 3, 6, 0, 2], 'table:use-regular-expressions="true"');
  for (const settings of ['table:use-wildcards="true"', 'table:use-regular-expressions="false"'])
    await checkCounts(data, ['=IFERROR(SEARCH("foo|bar";[.A1]);0)', '=SEARCH("foo|bar";[.A6])'], [0, 1], settings);
});

test('COUNTIF pattern switches, true blanks and calculated arrays survive ODS and XLSX', async () => {
  const values = [null, 0, 1, '=TRUE()', '=""', 'A', 'a', 'abc', '=1/0', '1', 'Abc', 'AbC', 'aBc', 'abc', 'ABC', 'aBC', 'AbC', 'aBCx'];
  const patterns = ['.*', '.+', '(?-i)A', '(?-i)abc', 'a(?-i)B(?i)c', '(?-i)a(?i)b(?-i)C', '(?i)abc'];
  await checkCounts(values, patterns.map((pattern) => `=COUNTIF([.A1:.A18];"${pattern}")`), [17, 16, 1, 2, 3, 1, 8]);
  const formulas = ['COUNTIF', 'COUNTIFS'].flatMap((fn) => [0, 1, 2].map((key) => `=${fn}(IF([.A1:.A18]=1;[.A1:.A18];0);${key})`));
  await checkCounts(values, formulas, [16, 3, 1, 15, 2, 0], '', true);
  const word = ['=COUNTIF(IF([.A1:.A18]="abc";2;0);2)'];
  await checkCounts(values, word, [3], '', true);
  await checkCounts(values, word, [9], 'table:case-sensitive="false"', true);
  await checkCounts(values, ['=COUNTIF([.A1:.A18];".+")'], [0], 'table:use-wildcards="true"');
});

test('partial COUNTIF criteria search strings and numbers separately', async () => {
  const values = [null, 0, 5, 55, '5', '55', 'x5', '05', '5.0', 'X5b', 'one', 'onEone', 'stone', 'two'];
  const keys = ['5', '"5"', '"=5"', '"05"', '"<>5"', '"0"', '0', '"one"', '"<>one"', '"(?-i)One"', '"=x5"'];
  await checkCounts(values, keys.map((key) => `=COUNTIFS([.A1:.A14];${key})`), [1, 7, 7, 2, 7, 3, 1, 3, 11, 0, 2],
    'table:search-criteria-must-apply-to-whole-cell="false"');
});

test('an uncached LET opens without label guessing unless a formula or setting needs it', async () => {
  const local = 'COM.MICROSOFT.LET(_xlpm.amount;2;_xlpm.amount+2)';
  const setting = async (formula: string, before = '', other = '', cache = '') => {
    const table = `<table:table-row><table:table-cell table:formula="of:=${formula}" ${cache}/>${other}</table:table-row>`;
    return find(await xmlOf(await read({ table, before })), 'table:calculation-settings')[0]?.attributes['table:automatic-find-labels'];
  };
  expect(await setting(local)).toBe('false');
  expect(await setting(local, '<table:calculation-settings table:automatic-find-labels="true"/>')).toBe('true');
  expect(await setting(local, '', '<table:table-cell table:formula="of:=SUM(\'unresolved\')"/>')).not.toBe('false');
  expect(await setting(local, '', '', 'office:value-type="float" office:value="4"')).not.toBe('false');
  expect(await setting('SUM([.A2:.A10])')).not.toBe('false');
});

test('CLEAN removes unassigned characters across ODS and Excel saves, including computed code points', async () => {
  const cell = (formula: string) => `<table:table-cell table:formula="of:=${formula.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"/>`;
  const table = [0, 127, 159, 160, 888, 64976, 65534, 131070, 192513, 128060].map((code, i) =>
    `<table:table-row><table:table-cell office:value-type="float" office:value="${code}"/>`
    + cell(`UNICHAR([.A${i + 1}])`) + cell(`CLEAN("a"&[.B${i + 1}]&"b")`) + cell(`CLEAN(UNICHAR([.A${i + 1}]))`)
    + '</table:table-row>').join('');
  const book = await read({ table });
  const expected = ['ab', 'ab', 'ab', 'a\u00a0b', 'ab', 'ab', 'ab', 'ab', 'ab', 'a🐼b'];
  for (const doc of [book, await again(book), await again(await again(book)), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(doc, { all: true });
    await calc.finish();
    expect(expected.map((_, r) => calc.value(0, r, 2))).toEqual(expected);
    expect(expected.map((_, r) => calc.value(0, r, 3))).toEqual(expected.map((value) => value.slice(1, -1)));
    expect(calc.value(0, 6, 1)).toBe('\ufffe');
    expect(doc.sheets[0]!.grid.cell(6, 3)?.formula).toBe(book.sheets[0]!.grid.cell(6, 3)?.formula);
  }
});

test('CLEAN conversion follows its own inputs and leaves unrelated characters out of the formula', async () => {
  const rows = Array.from({ length: 40 }, (_, i) =>
    `<table:table-row><table:table-cell table:formula="of:=UNICHAR(${0x40000 + i})"/></table:table-row>`);
  rows.push('<table:table-row><table:table-cell table:formula="of:=CLEAN([.A40])"/>'
    + '<table:table-cell table:formula="of:=CLEAN(UNICHAR(888))"/></table:table-row>');
  const book = await read({ table: rows.join('') });
  const sheet = book.sheets[0]!;
  expect(sheet.grid.cell(40, 0)?.formula).toBe(`CLEAN(SUBSTITUTE(SUBSTITUTE(A40,"${String.fromCodePoint(0x40000 + 39)}",""),UNICHAR(127),""))`);
  const calc = new Calculation(await xlsx.read!(await xlsx.write!(book)), { all: true });
  await calc.finish();
  expect([calc.value(0, 40, 0), calc.value(0, 40, 1)]).toEqual(['', '']);
});

test('old and current Calc currency conversions keep references without requiring Excel add-ins', async () => {
  const functions = ['ORG.OPENOFFICE.CONVERT([.A1];[.B1];[.C1])', 'EUROCONVERT([.A1];[.B1];[.C1])',
    'EUROCONVERT(1234.987;"FRF";"DEM";1;3)', 'EUROCONVERT(1234.987;"DEM";"EUR";;3)',
    'EUROCONVERT(100;"EUR";"SKK";;)', 'ORG.OPENOFFICE.CONVERT(1;"EUR";"skK")'];
  const table = '<table:table-row><table:table-cell office:value-type="float" office:value="100"/>'
    + '<table:table-cell office:value-type="string" office:string-value="EUR"/>'
    + '<table:table-cell office:value-type="string" office:string-value="PTE"/>'
    + functions.map((f) => `<table:table-cell table:formula="of:=${f.replaceAll('"', '&quot;')}"/>`).join('') + '</table:table-row>';
  const book = await read({ table });
  for (const doc of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(doc, { all: true });
    await calc.finish();
    expect(functions.map((_, i) => calc.value(0, 0, i + 3))).toEqual([
      20048.2, 20048.2, expect.closeTo(368.22998159, 10), 631.44, { error: '#VALUE!' }, { error: '#N/A' },
    ]);
    const saved = find(await xmlOf(doc), 'table:table-cell').map((node) => node.attributes['table:formula']).filter(Boolean);
    expect(saved).toEqual(functions.map((f) => 'of:=' + f));
  }
});

test('Calc measurement factors follow changes to the quantity and never apply to an edited unit pair', async () => {
  const table = '<table:table-row><table:table-cell office:value-type="float" office:value="1"/>'
    + '<table:table-cell office:value-type="string" office:string-value="ly"/>'
    + '<table:table-cell office:value-type="string" office:string-value="m"/>'
    + '<table:table-cell table:formula="of:=CONVERT([.A1];[.B1];[.C1])"/>'
    + '<table:table-cell table:formula="of:=CONVERT(1;&quot;BTU&quot;;&quot;c&quot;)"/>'
    + '<table:table-cell table:formula="of:=CONVERT(1;&quot;bogus&quot;;&quot;ft&quot;)"/>'
    + '<table:table-cell table:formula="of:=CONVERT(NA();&quot;bogus&quot;;&quot;ft&quot;)"/></table:table-row>';
  const book = await read({ table });
  const changed = (doc: Workbook, column: number, value: string | number): Workbook =>
    applyAll(doc, [{ path: ['sheets', 0, 'grid'], edit: { cells: [[0, column, { value }]] } }]);
  for (const doc of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(doc, { all: true });
    await calc.finish();
    expect([3, 4, 5, 6].map((column) => calc.value(0, 0, column))).toEqual([
      9460528000000000, 252.165488508169, { error: '#VALUE!' }, { error: '#N/A' },
    ]);
    for (const [column, value, expected] of [[0, 2, 18921056000000000], [1, 'km', 1000]] as const) {
      const updated = new Calculation(changed(doc, column, value), { all: true });
      await updated.finish();
      expect(updated.value(0, 0, 3)).toBe(expected);
    }
    const saved = find(await xmlOf(doc), 'table:table-cell').map((node) => node.attributes['table:formula']).filter(Boolean);
    expect(saved[0]).toBe('of:=CONVERT([.A1];[.B1];[.C1])');
  }
});

test('a saved decimal factor returns to CONVERT while an edited factor stays as written', async () => {
  const source = 'CONVERT(1,"g","brton")';
  const converted = calcMeasures(source, (await read({ table: '' })).sheets[0]!.grid);
  expect(converted).toContain('*9.842065E-7');
  expect(originalMeasures(converted.replace('9.842065E-7', '0.0000009842065'))).toBe(source);
  const edited = converted.replace('9.842065E-7', '0.0000009842066');
  expect(originalMeasures(edited)).toBe(edited);
});

test('Calc add-in matrix formulas remain editable through ODS and XLSX', async () => {
  const matrix = (formula: string) => `<table:table-cell table:number-matrix-columns-spanned="1" table:number-matrix-rows-spanned="2" table:formula="of:=${formula}"/>`;
  const book = await read({ table: `<table:table-row>
    <table:table-cell office:value-type="string" office:string-value="111"/>
    ${matrix('BIN2DEC([.A1:.A2])')}${matrix('BIN2HEX([.A1:.A2])')}
    <table:table-cell table:formula="of:=DEC2HEX(TRUE())"/>
    <table:table-cell table:formula="of:=ERF(1;)"/>
    <table:table-cell table:formula="of:=ERF(1;0)"/>
    </table:table-row><table:table-row>
    <table:table-cell office:value-type="string" office:string-value="101"/>
    </table:table-row>` });
  for (const copy of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const sheet = copy.sheets[0]!;
    expect(sheet.grid.cell(0, 1)?.formula).toBe('BIN2DEC(+A1:A2)');
    const calc = new Calculation(copy, { all: true });
    await calc.finish();
    expect([calc.value(0, 0, 1), calc.value(0, 1, 1), calc.value(0, 0, 2), calc.value(0, 1, 2), calc.value(0, 0, 3)]).toEqual([7, 5, '7', '5', '1']);
    expect(calc.value(0, 0, 4)).toBeCloseTo(0.8427007929497149, 13);
    expect(calc.value(0, 0, 5)).toBeCloseTo(-0.8427007929497149, 13);
    const grid = sheet.grid.edited({ cells: [[1, 0, { value: '110' }]] });
    const edited = new Calculation({ ...copy, sheets: [{ ...sheet, grid }] }, { all: true });
    await edited.finish();
    expect([edited.value(0, 1, 1), edited.value(0, 1, 2)]).toEqual([6, '6']);
  }
});

test('Calc forecasts keep their model through XLSX while Excel gets an editable native formula', async () => {
  const args = '{2;4;7;8;11};{1;2;3;4;5}';
  const formulas = [`FORECAST.ETS(6;${args})`, `FORECAST.ETS.STAT(${args};1)`, `FORECAST.ETS.SEASONALITY(${args})`];
  const table = '<table:table-row>' + formulas.map((fx) => `<table:table-cell table:formula="of:=COM.MICROSOFT.${fx}"/>`).join('') + '</table:table-row>';
  const original = await read({ table }), file = await xlsx.write!(original), parts = readZip(file);
  const path = 'xl/worksheets/sheet1.xml', content = new TextDecoder().decode(parts.get(path)!.read());
  expect(content).toContain('_xlfn.FORECAST.ETS(6,');
  expect(content).toContain('_xlfn.FORECAST.ETS.SEASONALITY(');
  expect(content).not.toContain('FORECAST.ETS.ADD');
  const imported = await xlsx.read!(file);
  for (const copy of [original, imported, await xlsx.read!(await xlsx.write!(imported)), await again(imported)]) {
    const calculation = new Calculation(copy, { all: true });
    await calculation.finish();
    expect([0, 1, 2].map((c) => calculation.value(0, 0, c))).toEqual([12.5, 1, 2]);
    expect(copy.sheets[0]!.grid.cell(0, 0)?.formula).toBe('FORECAST.ETS.ADD(6,{2,4,7,8,11},{1,2,3,4,5})');
  }

  // Excel keeps the extension on save. A change to the visible formula invalidates its marker.
  const changed = content.replace('_xlfn.FORECAST.ETS(6,', '_xlfn.FORECAST.ETS(7,');
  const edited = await xlsx.read!(writeZip([...parts.values()].map((entry) => ({
    name: entry.name, data: entry.name === path ? new TextEncoder().encode(changed) : entry.read(),
  }))));
  expect(edited.sheets[0]!.grid.cell(0, 0)?.formula).toBe('FORECAST.ETS(7,{2,4,7,8,11},{1,2,3,4,5})');
  expect(edited.sheets[0]!.grid.cell(0, 1)?.formula).toContain('FORECAST.ETS.STAT.ADD(');
});

test('Calc factors, overlaps and omitted arguments survive ODS and XLSX', async () => {
  await checkCounts([2, 6, null, '99', 'abc', '=TRUE()', '=FALSE()'], [
    '=LCM([.A1:.A5])', '=GCD([.A1:.A5])', '=LCM([.A3])', '=LCM([.A3:.A3])', '=GCD([.A4])',
    '=GCD([.A1:.A6])', '=LCM([.A1:.A7])', '=LCM(6;)', '=GCD(;6)', '=LCM(([.A1]~[.A3]))',
    '=COUNTBLANK(([.A1:.A4]~[.A3:.A5]))', '=ROWS([.A1:.A3];[.A1:.A7])', '=COLUMNS({1;2;3};{4;5})',
    '=COUNTIF(([.A1:.A2]~[.A2:.A3]);6)', '=SUMIF(([.A1:.A2]~[.A2:.A3]);6)',
  ], [6, 2, 0, 1, 99, 1, 0, 0, 6, 2, 2, 10, 5, 2, 12]);
});

test('Calc rounds ranks to significant digits and preserves the requested precision on edits', async () => {
  const digits = ['PERCENTRANK', 'COM.MICROSOFT.PERCENTRANK.INC', 'COM.MICROSOFT.PERCENTRANK.EXC'];
  const formulas = [
    ...digits.map((name) => `${name}({0;1};[.A1];[.B1])`), 'PERCENTRANK({0;1};0.00125;2)',
    'PERCENTRANK({0;1};NA())', 'PERCENTRANK({0;1};2)', 'PERCENTRANK({0;1};0;0)', 'PERCENTRANK({0};0)', 'PERCENTRANK({0;1};0;2)',
  ];
  const table = '<table:table-row><table:table-cell office:value-type="float" office:value="0.125"/><table:table-cell office:value-type="float" office:value="2"/>'
    + formulas.map((formula) => `<table:table-cell table:formula="of:=${formula}"/>`).join('') + '</table:table-row>';
  const book = await read({ table });
  const xml = new TextDecoder().decode(await fods.write!(book));
  expect(xml).toContain('PERCENTRANK({0;1};[.A1];[.B1])');
  expect(xml).not.toContain('_twPoint');
  for (const copy of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(copy, { all: true });
    await calc.finish();
    expect(formulas.map((_, i) => calc.value(0, 0, i + 2))).toEqual([
      0.13, 0.13, 0.38, 0.0013, { error: '#N/A' }, { error: '#VALUE!' }, { error: '#VALUE!' }, 1, 0,
    ]);
    const sheet = copy.sheets[0]!;
    const grid = sheet.grid.edited({ cells: [[0, 0, { value: 0.375 }], [0, 1, { value: 1 }], [1, 0, { formula: 'PERCENTRANK({0,1},0.375,2)' }]] });
    const edited = new Calculation({ ...copy, sheets: [{ ...sheet, grid }] }, { all: true });
    await edited.finish();
    expect([edited.value(0, 0, 2), edited.value(0, 1, 0)]).toEqual([0.4, 0.37]);
  }
  const nested = 'PERCENTRANK(A1:A5,PERCENTRANK({0,1},B2),2)';
  const changed = calcRanks(nested).replaceAll('_twDigits-1', '_twDigits-2');
  expect(originalRanks(calcRanks(nested))).toBe(nested);
  expect(originalRanks(changed)).toBe(changed);
});

test('Calc criteria distinguish numeric strings, values and logical cells, even in unions', async () => {
  const values = [0, 1, '=TRUE()', '=FALSE()', '0', '1', '01', 'TRUE', 'FALSE', 2, null, -1];
  await checkCounts(values, [
    '=COUNTIF([.A1:.A12];0)', '=COUNTIF([.A1:.A12];1)', '=COUNTIF([.A1:.A12];"1")',
    '=COUNTIF([.A1:.A12];"=01")', '=COUNTIF([.A1:.A12];"<>0")', '=COUNTIF([.A1:.A12];">=1")',
    '=COUNTIF([.A1:.A12];TRUE())', '=COUNTIF([.A1:.A12];"FALSE")', '=COUNTIF([.A1:.A12];[.A7])',
    '=COUNTIF([.A1:.A12];[.A11])', '=SUMIF([.A1:.A12];1)', '=SUMIF([.A1:.A12];"<>0")', '=SUMIF([.A1:.A12];"<>")',
    '=COUNTIF(([.A1:.A4]~[.A3:.A7]);1)', '=SUMIF(([.A1:.A4]~[.A3:.A7]);TRUE())', '=SUMIF(([.A1:.A4]~[.A10:.A12]);-1)',
  ], [2, 2, 3, 3, 9, 3, 2, 3, 3, 2, 2, 3, 3, 3, 3, -1]);
});

test('Calc criteria stay editable and only unchanged conversions become native on ODS output', async () => {
  const book = await read({ table: '<table:table-row><table:table-cell office:value-type="float" office:value="1"/>'
    + '<table:table-cell office:value-type="boolean" office:boolean-value="true"/>'
    + '<table:table-cell office:value-type="string" office:string-value="01"/>'
    + '<table:table-cell table:formula="of:=COUNTIF([.A1:.C1];[.A1])"/></table:table-row>' });
  const formula = book.sheets[0]!.grid.cell(0, 3)!.formula!;
  expect(originalCriteria(formula)).toBe('COUNTIF(A1:C1,A1)');
  const changed = formula.replace('_twNumber=1', '_twNumber=2');
  expect(changed).not.toBe(formula);
  expect(originalCriteria(changed)).toBe(changed);
  expect(new TextDecoder().decode(await fods.write!(book))).toContain('of:=COUNTIF([.A1:.C1];[.A1])');
  for (const copy of [book, await again(book), await xlsx.read!(await xlsx.write!(book))]) {
    const calc = new Calculation(copy, { all: true });
    await calc.finish();
    expect(calc.value(0, 0, 3)).toBe(2);
    const sheet = copy.sheets[0]!;
    const grid = sheet.grid.edited({ cells: [[0, 0, { value: '01' }], [1, 0, { formula: 'COUNTIF(A1:C1,1)' }]] });
    const edited = new Calculation({ ...copy, sheets: [{ ...sheet, grid }] }, { all: true });
    await edited.finish();
    expect([edited.value(0, 0, 3), edited.value(0, 1, 0)]).toEqual([3, 2]);
  }
});

// tdf#171682. Calc consumes a tilde before a letter as well as before * or ?.
// With no other character after it, the last tilde matches itself.
test('wildcard criteria, MATCH and SEARCH preserve Calc escapes through Excel', async () => {
  const data = ['~', '~~', '~~~', 'a', '~a', 'a~', 'ab', 'a~b', 'a~~b', 'a*', 'A', 'a*~'];
  await checkCounts([...data, ...data.map((_, i) => 2 ** i)], [
    '=COUNTIF([.A1:.A12];"~a")', '=COUNTIFS([.A1:.A12];"a*~")', '=COUNTIF([.A1:.A12];"?~")',
    '=SUMIF([.A1:.A12];"a~~b";[.A13:.A24])', '=SUMIF([.A1:.A12];"a~b";[.A13:.A24])',
    '=SUMIF([.A1:.A12];"~~~~";[.A13:.A24])', '=SUMIFS([.A13:.A24];[.A1:.A12];"a~~b")',
    '=MATCH("~";[.A1:.A12];0)', '=MATCH("a*~";[.A1:.A12];0)', '=SEARCH("~";"a~b")', '=SEARCH("~~~";"a~~b")',
    '=IFERROR(SEARCH("~";"missing");-1)', '=LEN("~a")',
  ], [2, 2, 2, 128, 64, 2, 128, 1, 6, 2, 2, -1, 2], 'table:use-wildcards="true" table:use-regular-expressions="false"');
  await checkCounts(data, ['=COUNTIF([.A1:.A12];"~a")'], [1], 'table:use-regular-expressions="true"');
});
