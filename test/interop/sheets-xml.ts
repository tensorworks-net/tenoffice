// Excel XML Spreadsheet 2003 examples from Calc's filter tests. Check the
// decoded data and calculations in addition to the two round trips.
import assert from 'node:assert/strict';
import { formatAt } from '../../src/sheets/format.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { widthsIn } from '../../src/sheets/widths.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/';

function xml(file: string, suite: number, line: number, title: string, check: Example<Workbook>['check']): Example<Workbook> {
  return {
    file: 'libreoffice/sc/qa/unit/data/xml/' + file + '.xml', title, check, office: true,
    issue: /^(tdf|rhbz)\d+$/.test(file) ? file.replace(/\d+$/, '#$&') : 'Calc XML Spreadsheet 2003',
    source: source + 'subsequent_filters_test' + (suite === 1 ? '' : suite) + '.cxx#L' + line,
  };
}

export const sheetXml: readonly Example<Workbook>[] = [
  xml('tdf63756', 4, 1057, 'Decode Windows-1250 Polish letters without substitution', (book) => {
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.value, 'ąęśćźżńół');
  }),
  xml('tdf153444', 4, 1066, 'Decode Latin-9 headers, preserving case and the micro sign', (book) => {
    const { grid } = book.sheets[0]!;
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((c) => grid.cell(0, c)?.value),
      ['time, sec', 'Body_Right_Z, g', 'Body_Left_Z, g', 'ÄÖÜ, µm/m', 'äöü, µm/m', 'ß, µm/m']);
  }),
  xml('tdf154311', 2, 384, 'AutoFilter runs from column A through Y, starting at row 11', (book) => {
    assert.equal(book.sheets[0]!.filter?.range, 'A11:Y12');
  }),
  xml('rhbz1390776', 3, 1792, 'Excel discards an unterminated SUM and retains its numeric answer', (book) => {
    // Calc closes the parentheses and obtains SUM(A18:A23). A generated
    // counterpart in Excel 2021 kept the cached 10 instead of computing 6.
    const { grid } = book.sheets[0]!;
    for (let row = 17; row <= 22; row++) assert.equal(grid.cell(row, 0)?.value, 1);
    assert.equal(grid.cell(27, 0)?.formula, undefined);
    assert.equal(grid.cell(27, 0)?.value, 10);
  }),
  xml('character-set', 3, 223, 'Cyrillic sheet name, headings and font character set', (book) => {
    const sheet = book.sheets[0]!;
    assert.equal(sheet.name, 'Лист1');
    assert.equal(sheet.grid.cell(3, 8)?.value, 'Сумма');
    assert.equal(sheet.grid.cell(2, 9)?.value, 'Остаток');
    assert.equal(formatAt(book, sheet, 3, 8).font?.charset, 204);
  }),
  xml('universal-content', 1, 266, 'R1C1 arithmetic and an overlapping row and column merge', async (book) => {
    const calc = await recalculate(book);
    assert.equal(book.sheets.length, 2);
    assert.deepEqual(book.sheets[0]!.merges, ['E2:F3']);
    assert.deepEqual([0, 1, 2, 3].map((r) => calc.value(0, r, 2)), [6, 5, -1, 11]);
  }),
  xml('empty-rows', 2, 1599, 'Explicit row indices position the sum below two empty rows', async (book) => {
    const { grid } = book.sheets[0]!;
    assert.equal(grid.cell(1, 1)?.value, undefined);
    assert.equal(grid.cell(2, 1)?.value, undefined);
    assert.equal(grid.cell(8, 1)?.formula, 'SUM(B4:B8)');
    assert.equal((await recalculate(book)).value(0, 8, 1), 15);
  }),
  xml('named-exp-global', 2, 1547, 'Workbook names include one and two columns', async (book) => {
    const calc = await recalculate(book);
    assert.deepEqual([0, 1].map((c) => book.sheets[0]!.grid.cell(6, c)?.formula), ['SUM(MyRange)', 'SUM(MyRange2)']);
    assert.deepEqual([0, 1].map((c) => calc.value(0, 6, c)), [15, 55]);
  }),
  xml('named-exp-local', 2, 1572, 'Each sheet resolves MyRange in its own scope', async (book) => {
    const calc = await recalculate(book);
    assert.deepEqual(book.sheets.map((s) => s.grid.cell(6, 0)?.formula), ['SUM(MyRange)', 'SUM(MyRange)']);
    assert.deepEqual([0, 1].map((s) => calc.value(s, 6, 0)), [27, 74]);
  }),
  xml('merged-cells', 2, 1394, 'Horizontal and vertical merges reserve all covered addresses', (book) => {
    assert.deepEqual([...(book.sheets[0]!.merges ?? [])].sort(), ['A2:A3', 'A4:A6', 'B1:C1', 'C3:F6', 'D1:F1']);
  }),
  xml('wrap-and-shrink', 3, 251, 'Wrap and shrink are independent alignment flags', (book) => {
    const alignments = [0, 1, 2].map((r) => formatAt(book, book.sheets[0]!, r, 1).align);
    assert.deepEqual(alignments.map((a) => [!!a?.wrap, !!a?.shrink]), [[false, false], [true, false], [false, true]]);
  }),
  xml('hidden-rows-columns', 3, 128, 'Hidden spans end before the next visible row or column', (book) => {
    for (let i = 0; i < 14; i++) {
      assert.equal(!!book.sheets[0]!.grid.row(i)?.hidden, [1, 2, 4, 8].includes(i));
      assert.equal(!!book.sheets[1]!.grid.column(i)?.hidden, [2, 3, 4, 5, 10].includes(i));
    }
  }),
  xml('column-width-row-height', 3, 177, 'Widths measured in points and repeated custom heights', (book) => {
    const { grid } = book.sheets[0]!, units = widthsIn(book);
    for (const [col, width] of [[0, 93], [1, 56], [2, 83], [3, 109], [5, 67], [7, 67], [10, 119], [11, 119]] as const)
      assert.ok(Math.abs(units.toPoints(grid.column(col)!.width!) - width) <= 0.375);
    assert.deepEqual([2, 3, 4, 5, 7, 8, 9, 12, 13].map((r) => grid.row(r)?.height), [20, 30, 40, 50, 25, 25, 25, 35, 35]);
  }),
  xml('background-color-standard', 2, 1425, 'Ten standard solid fills preserve white text', (book) => {
    const colors = ['C00000', 'FF0000', 'FFC000', 'FFFF00', '92D050', '00B050', '00B0F0', '0070C0', '002060', '7030A0'];
    for (const [i, rgb] of colors.entries()) {
      const { fill, font } = formatAt(book, book.sheets[0]!, i + 1, 0);
      assert.ok(fill?.type === 'pattern' && fill.pattern === 'solid');
      assert.deepEqual(fill.color, { rgb });
      assert.deepEqual(font?.color, { rgb: 'FFFFFF' });
    }
  }),
  xml('border-colors', 3, 74, 'Right edges, contrasting sides and crossed diagonals retain their colors', (book) => {
    const at = (row: number) => formatAt(book, book.sheets[0]!, row - 1, 1).borders;
    assert.deepEqual([3, 4, 5].map((r) => at(r)?.right?.color), ['FF0000', '0070C0', '00B050'].map((rgb) => ({ rgb })));
    const b = at(7);
    assert.deepEqual(b?.left?.color, { rgb: 'FFFF00' });
    assert.deepEqual(b?.right?.color, { rgb: '7030A0' });
    assert.deepEqual(b?.diagonal?.color, { rgb: '00B0F0' });
    assert.ok(b?.diagonalDown && b.diagonalUp);
  }),
  xml('border-directions', 2, 1629, 'Individual edges and both diagonal directions remain distinct', (book) => {
    const sides = [2, 4, 6, 8, 10, 12, 14].map((n) => {
      const b = formatAt(book, book.sheets[0]!, n - 1, 1).borders;
      return [b?.top, b?.left, b?.right, b?.bottom, b?.diagonalDown, b?.diagonalUp].flatMap((v, i) => v ? [i] : []);
    });
    assert.deepEqual(sides, [[0], [1], [2], [3], [4], [5], [4, 5]]);
  }),
  xml('autofilter-text', 3, 283, 'Six text filters retain comparison operators, wildcards and conjunctions', (book) => {
    const expected = [
      ['Equals', 1, 'equal', false, ['Japan', 'China']], ['Does Not Equal', 1, 'notEqual', true, ['NV', 'FL']],
      ['Begins With', 1, 'equal', false, ['Be*']], ['Ends With', 1, 'equal', false, ['*lic']],
      ['Contains', 0, 'equal', false, ['*ing*']], ['Does Not Contain', 0, 'notEqual', false, ['*an*']],
    ] as const;
    assert.equal(book.sheets.length, expected.length);
    for (const [i, [name, offset, operator, and, values]] of expected.entries()) {
      const sheet = book.sheets[i]!, col = sheet.filter?.columns?.[offset];
      assert.equal(sheet.name, name);
      assert.ok(col?.type === 'custom');
      assert.equal(!!col.and, and);
      assert.deepEqual(col.conditions, values.map((value) => ({ operator, value })));
    }
  }),
];
