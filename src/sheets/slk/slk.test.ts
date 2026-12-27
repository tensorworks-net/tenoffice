import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { formatAt, NORMAL } from '../format.ts';
import { gridOf } from '../grid.ts';
import { readSlk, writeSlk } from './index.ts';

const cellsOf = (lines: string[]) => [...readSlk(['ID;PWXL;N;E', ...lines, 'E'].join('\r\n')).sheets[0]!.grid.cells()];

test('Excel names both SYLK sheets and tab-delimited .slk files after the basename', () => {
  const options = { name: 'examples/Table of figures.v1.slk' };
  for (const data of ['ID;PWXL;N;E\r\nC;Y1;X1;K2\r\nE', 'A\tB\r\n1\t2']) {
    const book = readSlk(data, options);
    expect(book.sheets[0]!.name).toBe('Table of figures.v1');
    expect(readSlk(writeSlk(book), options).sheets[0]!.name).toBe('Table of figures.v1');
  }
  expect(readSlk('ID;PWXL;N;E\r\nE').sheets[0]!.name).toBe('Sheet1');
});

test('a cell stays in the row and column of the one before, where it says nothing', () => {
  expect(cellsOf(['C;Y2;X1;K"a"', 'C;X2;K5', 'C;Y3;KTRUE'])).toEqual([
    [1, 0, { value: 'a' }],
    [1, 1, { value: 5 }],
    [2, 1, { value: true }],
  ]);
});

test('a tab-delimited ID header in a .slk file is data, not an ID record', () => {
  const table = readSlk('ID\tAmount\r\n1\t2', { name: 'Alpha.slk' }).sheets[0]!;
  expect([...table.grid.cells()].map(([, , c]) => c.value)).toEqual(['ID', 'Amount', 1, 2]);
  expect(readSlk('ID My file\r\n1').sheets[0]!.grid.cell(0, 0)?.value).toBe('ID My file');
  expect(readSlk('ID \r\nC;Y1;X1;K8\r\nE').sheets[0]!.grid.cell(0, 0)?.value).toBe(8);
});

test('formulas are in R1C1', () => {
  expect(cellsOf(['C;Y3;X1;K3;ESUM(R[-2]C:R[-1]C)'])).toEqual([[2, 0, { value: 3, formula: 'SUM(A1:A2)' }]]);
});

test('an array formula keeps both ends of its range', () => {
  const first = readSlk('ID;PWXL;N;E\nC;Y2;X3;K5;R4;C6;MRC[-2]:R[2]C[1]+5\nE');
  const cell = first.sheets[0]!.grid.cell(1, 2);
  expect(cell).toEqual({ value: 5, array: 'C2:F4', formula: 'A2:D4+5' });
  expect(readSlk(writeSlk(first)).sheets[0]!.grid.cell(1, 2)).toEqual(cell);
});

test('every saved result inside an array points to its first cell, as Excel requires', () => {
  const first = readSlk('ID;PWXL;N;E\nC;Y2;X3;K8;R3;C4;MR[-1]C[-2]:RC[-1]+5\nC;X4;K8;I;R2;C3\nC;Y3;X3;K8;I\nC;X4;K8;I\nC;Y4;X3;K9\nE');
  const text = writeSlk(first);
  expect(text.split('\r\n').filter((line) => line.startsWith('C;'))).toEqual([
    'C;Y2;X3;K8;R3;C4;MR[-1]C[-2]:RC[-1]+5', 'C;X4;K8;I;R2;C3', 'C;Y3;X3;K8;I;R2;C3', 'C;X4;K8;I;R2;C3', 'C;Y4;X3;K9',
  ]);
  expect(readSlk(text)).toEqual(first);
});

test('a literal escape is not the start of an accent or a line break', () => {
  const values = ['\x1bNBe', '\x1b :', ';;\x1b;\n\x1b', '\0'];
  const first = createWorkbook({ sheets: [{ name: 'S', rows: [values] }] });
  expect([...readSlk(writeSlk(first)).sheets[0]!.grid.cells()].map(([, , { value }]) => value)).toEqual(values);
});

test('a doubled semicolon is one, and an escape a letter or a line break', () => {
  expect(cellsOf(['C;Y1;X1;K"a;;b"', 'C;X2;K"caf\x1bNBe"', 'C;X3;K"x\x1b :y"']).map(([, , { value }]) => value)).toEqual([
    'a;b', 'café', 'x\ny',
  ]);
});

test('formats come from the list of codes and from letters', () => {
  const [[, , cell]] = cellsOf(['P;PGeneral', 'P;P0.00%', 'F;P1;FG0C;SDI;Y1;X1', 'C;K0.5']) as [
    [number, number, { format?: object }],
  ];
  expect(cell).toEqual({
    value: 0.5,
    format: { number: '0.00%', align: { horizontal: 'center' }, font: { bold: true, italic: true } },
  });
});

test('what is written is read again', () => {
  const grid = gridOf({
    cells: [
      [0, 0, { value: 'a;b\nc' }],
      [0, 2, { value: 1.5, format: { number: '0.00', font: { bold: true } } }],
      [4, 0, { value: 3, formula: 'A1+$C$1' }],
      [4, 1, { value: { error: '#DIV/0!' } }],
    ],
    columns: [[1, 2, { width: 20.7109375, custom: true }]],
  });
  const again = readSlk(writeSlk(createWorkbook({ sheets: [{ name: 'S', grid }] }))).sheets[0]!.grid;
  expect(again.toJSON()).toEqual(grid.toJSON());
});

test('a file without the ID of SYLK is read as text, as Excel does', () => {
  expect(readSlk('P;Pone\ttwo').sheets[0]!.grid.cell(0, 1)?.value).toBe('two');
  expect([...readSlk('P;P 1\tb').sheets[0]!.grid.cells()].map(([, column, { value }]) => [column, value])).toEqual([
    [0, 'P;P 1'],
    [1, 'b'],
  ]); // only tabs divide
});

test('fonts, borders and the formats of columns come back', () => {
  const text = [
    'ID;PWXL;N;E', 'P;PGeneral', 'P;P0.00', 'P;FCalibri;M220', 'P;EArial;M200;SB', 'F;W1 3 20', 'F;P1;FG0C;C2',
    'F;P0;FG0G;SDM2TL;Y1;X1', 'C;K1', 'C;X2;K2', 'F;P0;FG0G;X3', 'C;K3', 'E',
  ].join('\r\n');
  const first = readSlk(text), [sheet] = first.sheets;
  expect(sheet!.grid.cell(0, 0)?.format).toEqual({
    font: { font: { latin: 'Arial' }, size: 10, bold: true },
    borders: { top: { style: 'thin' }, left: { style: 'thin' } },
  });
  expect(sheet!.grid.cell(0, 1)?.format).toEqual({ align: { horizontal: 'center' }, number: '0.00' }); // its column's
  expect(sheet!.grid.cell(0, 2)?.format).toBeUndefined();
  expect(readSlk(writeSlk(first))).toEqual(first);
});

test('the first font is that of cells that name none; defaults and colors come back', () => {
  const first = readSlk(
      [
        'ID;PWXL;N;E', 'P;PGeneral', 'P;FArial;M200', 'P;EArial;M240;L11', 'F;P0;DG0G10;M255', 'F;W3 3 14', 'F;SM0;Y1;X1', 'C;K1',
        'F;SM2;X2', 'C;K2', 'E',
      ].join('\r\n'),
    ),
    [sheet] = first.sheets;
  expect(first.styles[NORMAL]?.format.font).toEqual({ font: { latin: 'Arial' }, size: 10, color: { theme: 'dk1' } });
  expect(sheet!.defaults).toEqual({ baseColumnWidth: 10, rowHeight: 12.75 });
  expect(sheet!.grid.column(2)).toEqual({ width: 14.7109375, custom: true });
  expect(sheet!.grid.cell(0, 0)).toEqual({ value: 1 });
  expect(sheet!.grid.cell(0, 1)?.format).toEqual({ font: { size: 12, color: { indexed: 10 } } });
  expect(readSlk(writeSlk(first))).toEqual(first);
});

test('black text where the usual one is red', () => {
  const first = readSlk(
      ['ID;PWXL;N;E', 'P;PGeneral', 'P;FArial;M200;L11', 'P;EArial;M200;L9', 'F;SM2;Y1;X1', 'C;K1', 'C;X2;K2', 'E'].join('\r\n'),
    ),
    [sheet] = first.sheets;
  expect([first.styles[NORMAL]?.format.font?.color, sheet!.grid.cell(0, 0)?.format, sheet!.grid.cell(0, 1)?.format]).toEqual([
    { indexed: 10 },
    { font: { color: { indexed: 8 } } },
    undefined,
  ]);
  expect(readSlk(writeSlk(first))).toEqual(first);
});

test('a cell that is not bold where the usual font is', () => {
  const first = readSlk(
      ['ID;PWXL;N;E', 'P;PGeneral', 'P;FArial;M200;SBI', 'P;EArial;M200;SI', 'F;SM2;Y1;X1', 'C;K1', 'C;X2;K2', 'E'].join('\r\n'),
    ),
    [sheet] = first.sheets;
  expect([sheet!.grid.cell(0, 0)?.format, sheet!.grid.cell(0, 1)?.format]).toEqual([{ font: { bold: false } }, undefined]);
  expect(readSlk(writeSlk(first))).toEqual(first);
});

test('a plain row in a column that is not', () => {
  const first = readSlk(
      ['ID;PWXL;N;E', 'P;PGeneral', 'P;P0.00', 'F;P1;FG0G;C1', 'F;P0;FG0G;M600;R2', 'C;Y1;X1;K1', 'C;Y2;K2', 'E'].join('\r\n'),
    ),
    { grid } = first.sheets[0]!;
  expect([formatAt(first, first.sheets[0]!, 0, 0).number, formatAt(first, first.sheets[0]!, 1, 0).number]).toEqual(['0.00', undefined]);
  expect(grid.row(1)?.height).toBe(30);
  expect(readSlk(writeSlk(first))).toEqual(first);
});

test('a row that begins with a cell of which there is nothing to say stays where it is', () => {
  const workbook = createWorkbook({ sheets: [{ name: 'S', rows: [['a', 'b'], [{ format: {} }, 'c', 'd']] }] });
  expect([...readSlk(writeSlk(workbook)).sheets[0]!.grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([
    [0, 0, 'a'], [0, 1, 'b'], [1, 1, 'c'], [1, 2, 'd'],
  ]);
});
