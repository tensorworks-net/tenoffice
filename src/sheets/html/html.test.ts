import { describe, expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { gridOf, type GridData } from '../grid.ts';
import type { Sheet } from '../model.ts';
import { readHtml, writeHtml } from './index.ts';

const sheetOf = (html: string): Sheet => readHtml(html).sheets[0]!;
const valuesOf = (html: string) => [...sheetOf(html).grid.cells()].map(([row, column, { value }]) => [row, column, value]);

describe('reading', () => {
  test('a table is cells, and what is typed as a number is one', () => {
    expect(valuesOf('<table><tr><th>a<th>b<tr><td>1,234.5<td>50%</table>')).toEqual([[0, 0, 'a'], [0, 1, 'b'], [1, 0, 1234.5], [1, 1, 0.5]]);
  });

  test('cells over several rows and columns are merged, and push the others aside', () => {
    const sheet = sheetOf('<table><tr><td rowspan=2>a<td colspan=2>b<tr><td>c<td>d</table>');
    expect(sheet.merges).toEqual(['A1:A2', 'B1:C1']);
    expect([...sheet.grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([[0, 0, 'a'], [0, 1, 'b'], [1, 1, 'c'], [1, 2, 'd']]);
  });

  test('a table in a cell takes rows and columns of the sheet', () => {
    expect(valuesOf('<table><tr><td><table><tr><td>1<td>2<tr><td>3<td>4</table><td>x<tr><td>y<td>z</table>')).toEqual([[0, 0, 1], [0, 1, 2], [0, 2, 'x'], [1, 0, 3], [1, 1, 4], [2, 0, 'y'], [2, 2, 'z']]);
  });

  test('paragraphs beside tables are rows, in cells they are lines', () => {
    expect(valuesOf('<h1>Title</h1><p>Text<table><tr><td><p>one</p><p>two</p></table>after')).toEqual([[0, 0, 'Title'], [1, 0, 'Text'], [2, 0, 'one\ntwo'], [3, 0, 'after']]);
  });

  test('spaces and line breaks of the source are nothing', () => {
    expect(valuesOf('<table><tr><td>\n  a\n   b <br>\n c&nbsp;d </td></tr></table>')).toEqual([[0, 0, 'a b\nc\xa0d']]);
  });

  test('styles become formats', () => {
    const { format } = sheetOf('<style>.x{font-weight:700;background:#ff0;border:.5pt solid red;mso-number-format:"0\\.00"}</style><table><tr><td class=x align=center>5</table>').grid.cell(0, 0)!;
    expect(format).toMatchObject({ number: '0.00', font: { bold: true }, fill: { pattern: 'solid', color: { rgb: 'FFFF00' } }, borders: { left: { style: 'thin', color: { rgb: 'FF0000' } } }, align: { horizontal: 'center' } });
  });

  test('part of a text can look different', () => {
    expect(sheetOf('<table><tr><td>a<b>b</b></table>').grid.cell(0, 0)?.value).toMatchObject({ blocks: [{ content: [{ text: 'a', props: {} }, { text: 'b', props: { bold: true } }] }] });
  });

  test('what Excel says of a value counts more than the text', () => {
    const { grid } = sheetOf('<table><tr><td x:num="0.123456" x:fmla="=A2*2">12%<td x:str>007<td style="mso-number-format:\'\\@\'">1/2</table>');
    expect(grid.cell(0, 0)).toMatchObject({ value: 0.123456, formula: 'A2*2' });
    expect(grid.cell(0, 1)?.value).toBe('007');
    expect(grid.cell(0, 2)?.value).toBe('1/2');
  });

  test('so does what Google Sheets and Calc say', () => {
    const { grid } = sheetOf(`<table><tr><td data-sheets-value='{"1":3,"3":45322}' data-sheets-numberformat='{"1":5,"2":"d. mmm"}'>31. Jan<td data-sheets-value='{"1":3,"3":2}' data-sheets-formula="=R[0]C[-1]+1">2<td sdval="1.5" sdnum="1033;0;0.00">1.50</table>`);
    expect(grid.cell(0, 0)).toEqual({ value: 45322, format: { number: 'd. mmm' } });
    expect(grid.cell(0, 1)).toEqual({ value: 2, formula: 'A1+1' });
    expect(grid.cell(0, 2)).toEqual({ value: 1.5, format: { number: '0.00' } });
  });

  test('formulas in the text of a page stay text', () => {
    expect(valuesOf('<table><tr><td>=1+1</table>')).toEqual([[0, 0, '=1+1']]);
  });

  test('links and pictures go along', () => {
    const { links, drawings } = sheetOf('<table><tr><td><a href="https://example.com/">x</a><td><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width=40 height=20 alt=Dot></table>');
    expect(links).toEqual([{ range: 'A1', link: { url: 'https://example.com/' } }]);
    expect(drawings).toMatchObject([{ anchor: { from: { cell: 'B1' }, width: 30, height: 15 }, drawing: { type: 'picture', description: 'Dot' } }]);
  });

  test('scripts, styles and what is not shown are left out', () => {
    expect(valuesOf('<script>x</script><table><tr><td>a<span style="display:none">b</span></table>')).toEqual([[0, 0, 'a']]);
  });
});

describe('writing', () => {
  const again = (data: GridData, rest: Partial<Sheet> = {}): Sheet => sheetOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', grid: gridOf(data), ...rest }] })));

  test('values and formulas come back', () => {
    const { grid } = again({ cells: [[0, 0, { value: 'a<b' }], [0, 1, { value: 0.123456789, format: { number: '0%' } }], [1, 0, { value: true }], [1, 1, { value: 3, formula: 'A1&"x"' }], [2, 0, { value: '007' }], [2, 1, { value: { error: '#N/A' } }]] });
    expect([...grid.cells()].map(([row, column, { value, formula }]) => [row, column, value, formula])).toEqual([
      [0, 0, 'a<b', undefined], [0, 1, 0.123456789, undefined], [1, 0, true, undefined], [1, 1, 3, 'A1&"x"'], [2, 0, '007', undefined], [2, 1, { error: '#N/A' }, undefined],
    ]);
    expect(grid.cell(0, 1)?.format?.number).toBe('0%');
  });

  test('merged cells come back', () => {
    expect(again({ cells: [[0, 0, { value: 1 }], [2, 2, { value: 2 }]] }, { merges: ['A1:B2'] }).merges).toEqual(['A1:B2']);
  });

  test('hidden rows and columns are left out', () => {
    const { grid } = again({ cells: [[0, 0, { value: 'a' }], [0, 1, { value: 'secret' }], [1, 0, { value: 'secret' }], [2, 0, { value: 'b' }]], rows: [[1, 1, { hidden: true }]], columns: [[1, 1, { hidden: true }]] });
    expect([...grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([[0, 0, 'a'], [1, 0, 'b']]);
  });

  test('columns stay as wide as they are', () => {
    const cells = [[0, 0, { value: 'a' }], [0, 1, { value: 'b' }], [0, 2, { value: 'c' }]] as const, columns = [[0, 1, { width: 20 }], [1, 1, { width: 90 / 7 }]] as const;
    const page = writeHtml(createWorkbook({ sheets: [{ name: 'S', grid: gridOf({ cells: [...cells], columns: [...columns] }) }] }));
    expect(page.match(/width:\d+px/g)).toEqual(['width:140px', 'width:90px', 'width:64px']);
    const { grid } = readHtml(page).sheets[0]!;
    expect([0, 1, 2].map((column) => grid.column(column)?.width)).toEqual([20, expect.closeTo(90 / 7, 3), expect.closeTo(64 / 7, 3)]);
    // What Excel says of a column of 90 pixels
    expect(readHtml("<table><col width=90 style='mso-width-source:userset;mso-width-alt:3291;width:68pt'><tr><td>a</table>").sheets[0]!.grid.column(0)?.width).toBeCloseTo(90 / 7, 2);
  });

  test('texts stay texts, with all of their spaces', () => {
    const texts = [' a  b ', 'a\tb', '#N/A', '007', 'x\n  y', 'plain text'];
    const book = createWorkbook({ sheets: [{ name: 'S', grid: gridOf({ cells: texts.map((value, row) => [row, 0, { value }]) }) }] }), page = writeHtml(book);
    expect([...readHtml(page).sheets[0]!.grid.cells()].map(([, , { value }]) => value)).toEqual(texts);
    expect(page).toContain('<span style="mso-spacerun:yes">&nbsp;&nbsp;</span>b');
  });
});
