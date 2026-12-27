import { describe, expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { gridOf } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { readSpreadsheetml } from './read.ts';
import { writeSpreadsheetml } from './write.ts';

const NAMESPACES =
  'xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"';
const bookOf = (table: string, { styles = '', options = '' } = {}): Workbook =>
  readSpreadsheetml(
    `<Workbook ${NAMESPACES}><Styles>${styles}</Styles><Worksheet ss:Name="S"><Table>${table}</Table>${options}</Worksheet></Workbook>`,
  );
const again = (workbook: Workbook): Workbook => readSpreadsheetml(writeSpreadsheetml(workbook));

describe('reading', () => {
  test('cells and rows count on from the last, unless they have an index', () => {
    const { grid } = bookOf(
      '<Row><Cell><Data ss:Type="Number">1</Data></Cell><Cell ss:Index="4"><Data ss:Type="String">x</Data></Cell></Row><Row ss:Index="5"><Cell><Data ss:Type="Boolean">1</Data></Cell></Row>',
    ).sheets[0]!;
    expect([...grid.cells()]).toEqual([[0, 0, { value: 1 }], [0, 3, { value: 'x' }], [4, 0, { value: true }]]);
  });

  test('merged cells move the next one', () => {
    const { grid, merges } = bookOf(
      '<Row><Cell ss:MergeAcross="2" ss:MergeDown="1"><Data ss:Type="Number">1</Data></Cell><Cell><Data ss:Type="Number">2</Data></Cell></Row>',
    ).sheets[0]!;
    expect(merges).toEqual(['A1:C2']);
    expect(grid.cell(0, 3)?.value).toBe(2);
  });

  test('the lines around merged cells are those of the cells at the edges', () => {
    const styles = '<Style ss:ID="s1"><Borders><Border ss:Position="Right" ss:LineStyle="Double"/></Borders></Style>';
    const book = bookOf('<Row><Cell ss:MergeAcross="1" ss:MergeDown="1" ss:StyleID="s1"/></Row>', { styles });
    expect(book.sheets[0]!.grid.cell(1, 1)?.format?.borders?.right?.style).toBe('double');
    const text = writeSpreadsheetml(book);
    expect(text.match(/<Cell[^>]*>/g)).toEqual(['<Cell ss:StyleID="s1" ss:MergeAcross="1" ss:MergeDown="1"/>']);
  });

  test('formulas count from their cell', () => {
    expect(
      bookOf(
        '<Row ss:Index="3"><Cell ss:Index="2" ss:Formula="=SUM(R[-2]C:R[-1]C)*R1C1"><Data ss:Type="Number">3</Data></Cell></Row>',
      ).sheets[0]!.grid.cell(2, 1),
    ).toEqual({ value: 3, formula: 'SUM(B1:B2)*$A$1' });
  });

  test('an incomplete R1C1 sum keeps the cached answer as in Excel 2021 (rhbz#1390776)', () => {
    const warnings: string[] = [];
    const table = '<Row ss:Index="28"><Cell ss:Formula="=sum(R[-10]C:R[-5]C"><Data ss:Type="Number">10</Data></Cell></Row>';
    const book = readSpreadsheetml(`<Workbook ${NAMESPACES}><Worksheet ss:Name="S"><Table>${table}</Table></Worksheet></Workbook>`,
      { onWarning: ({ where, message }) => warnings.push(where + ' ' + message) });
    expect(warnings).toEqual(['A28 Excel ignores this malformed SpreadsheetML formula']);
    for (const source of [book, again(book)]) expect(source.sheets[0]!.grid.cell(27, 0)).toEqual({ value: 10 });
  });

  test('invalid formulas lose their array ranges and text caches while dates, errors and Booleans remain', () => {
    const table = '<Row>' + [
      ['1+', 'Boolean', '1'], ['COUNTIF(1,2)', 'DateTime', '2021-07-27T00:00:00'],
      ['SUM(1))', 'Error', '#N/A'], ['SUM(', 'String', 'prior'],
    ].map(([f, type, value]) => `<Cell ss:Formula="=${f}" ss:ArrayRange="RC"><Data ss:Type="${type}">${value}</Data></Cell>`).join('') + '</Row>';
    const { grid } = bookOf(table).sheets[0]!;
    expect(grid.cell(0, 0)).toEqual({ value: true });
    expect(grid.cell(0, 1)).toEqual({ value: 44404 });
    expect(grid.cell(0, 2)).toEqual({ value: { error: '#N/A' } });
    expect(grid.cell(0, 3)?.value).toBeUndefined();
    expect(grid.cell(0, 3)?.formula).toBeUndefined();
    expect(grid.cell(0, 3)?.array).toBeUndefined();
  });

  test('quoted parentheses, missing arguments, unknown calls, spill and percent operators survive', () => {
    const formulas = ['LEN("xyz))")', '"("', 'SUM(2,,3)', 'foo(R1C1)', '10%', 'RC[-1]#', 'COUNTIF(R1C1,2)'];
    const book = bookOf('<Row>' + formulas.map((f) => '<Cell ss:Formula="=' + f.replaceAll('"', '&quot;') + '"/>').join('') + '</Row>');
    expect([...book.sheets[0]!.grid.cells()].map(([, , cell]) => cell.formula)).toEqual([
      'LEN("xyz))")', '"("', 'SUM(2,,3)', 'foo($A$1)', '10%', 'E1#', 'COUNTIF($A$1,2)',
    ]);
  });

  test('dates are numbers', () => {
    const { grid } = bookOf(
      '<Row><Cell><Data ss:Type="DateTime">2024-01-31T12:00:00.000</Data></Cell><Cell><Data ss:Type="DateTime">1899-12-31T06:00:00.000</Data></Cell></Row>',
    ).sheets[0]!;
    expect([grid.cell(0, 0)?.value, grid.cell(0, 1)?.value]).toEqual([45322.5, 0.25]);
  });

  test('a style says what differs from its parent', () => {
    const { styles, sheets } = bookOf('<Row><Cell ss:StyleID="s2"><Data ss:Type="Number">1</Data></Cell></Row>', {
      styles:
        '<Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Calibri" ss:Size="11"/></Style><Style ss:ID="s1" ss:Name="Good"><Interior ss:Color="#00FF00" ss:Pattern="Solid"/></Style><Style ss:ID="s2" ss:Parent="s1"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><NumberFormat ss:Format="Short Date"/></Style>',
    });
    expect(styles.Good?.format.fill).toEqual({ type: 'pattern', pattern: 'solid', color: { rgb: '00FF00' } });
    expect(sheets[0]!.grid.cell(0, 0)?.format).toEqual({ style: 'Good', number: 'm/d/yyyy', font: { bold: true } });
  });

  test('text can have parts that look different', () => {
    const { grid } = bookOf(
      '<Row><Cell><ss:Data ss:Type="String" xmlns="http://www.w3.org/TR/REC-html40">a<B><Font html:Color="#FF0000" xmlns:html="http://www.w3.org/TR/REC-html40">b</Font></B></ss:Data></Cell></Row>',
    ).sheets[0]!;
    expect(grid.cell(0, 0)?.value).toMatchObject({
      blocks: [
        {
          content: [
            { text: 'a', props: {} },
            { text: 'b', props: { bold: true, color: { rgb: 'FF0000' } } },
          ],
        },
      ],
    });
  });
});

describe('writing', () => {
  test('cells, rows and columns come back', () => {
    const grid = gridOf({
      cells: [
        [0, 1, { value: 'a & b\nc' }],
        [0, 3, { value: 1.5, formula: 'B1+$A$9', format: { number: '0.00', font: { bold: true } } }],
        [7, 0, { value: { error: '#DIV/0!' } }],
        [7, 2, { value: false, array: 'C8:C9', formula: 'A1:A2>1' }],
      ],
      rows: [
        [2, 3, { height: 30, custom: true }],
        [7, 1, { hidden: true }],
      ],
      columns: [
        [1, 2, { width: 20, custom: true }],
        [5, 1, { hidden: true }],
      ],
    });
    expect(again(createWorkbook({ sheets: [{ name: 'S', grid }] })).sheets[0]!.grid.toJSON()).toEqual(grid.toJSON());
  });

  test('so does what a sheet has beside them', () => {
    const sheet = {
      name: 'It’s',
      grid: gridOf({ cells: [[0, 0, { value: 1 }]] }),
      merges: ['A1:B2'],
      view: { frozenRows: 1, zoom: 0.8, gridLines: false, active: 'B3' },
      links: [{ range: 'A1', link: { url: 'https://example.com/?a=1&b=2' } }],
      validations: [
        {
          ranges: 'A2:A9',
          type: 'list' as const,
          formulas: ['$C$1:$C$3'],
          allowBlank: true,
          error: { show: true, title: 'No' },
          prompt: { show: true },
        },
      ],
      conditions: [
        {
          ranges: 'B1:B9', priority: 1, stop: true,
          format: { font: { bold: true } },
          rule: { type: 'cell' as const, operator: 'greaterThan' as const, formulas: ['A1'] },
        },
      ],
      filter: {
        range: 'A1:C9',
        columns: { 1: { type: 'custom' as const, conditions: [{ operator: 'greaterThan' as const, value: '5' }] } },
      },
      page: {
        landscape: true, paper: 9, fitWidth: 1, fitHeight: 0,
        margins: { left: 54, right: 54, top: 72, bottom: 72, header: 36, footer: 36 },
        rowBreaks: [4],
      },
      protection: { allowed: ['objects', 'scenarios', 'sort', 'selectLockedCells', 'selectUnlockedCells'] },
    };
    const { grid, id, ...rest } = again(createWorkbook({ sheets: [sheet] })).sheets[0]!, { grid: _, ...wanted } = sheet;
    expect(grid.cell(0, 0)?.value).toBe(1);
    expect(id).toBe('1');
    expect({ ...rest, protection: { allowed: [...rest.protection!.allowed].sort() } }).toEqual({
      ...wanted,
      protection: { allowed: [...wanted.protection.allowed].sort() },
    });
  });

  test('a comment on an empty cell has one made for it', () => {
    const [sheet] = again(
      createWorkbook({
        sheets: [
          {
            name: 'S',
            comments: [
              {
                id: '1', cell: 'C3', author: 'Me',
                text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'hi', props: {} }] }] },
              },
            ],
          },
        ],
      }),
    ).sheets;
    expect(sheet!.comments).toMatchObject([{ cell: 'C3', author: 'Me' }]);
  });

  test('a formula whose value is an empty text keeps that', () => {
    const cell = { value: '', formula: 'IF(A1>0,1,"")' };
    expect(
      again(createWorkbook({ sheets: [{ name: 'S', grid: gridOf({ cells: [[0, 1, cell]] }) }] })).sheets[0]!.grid.cell(0, 1),
    ).toEqual(cell);
  });
});
