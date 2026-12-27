import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { GridBuilder } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { findDelimiter } from './fields.ts';
import { read, write } from '../files.ts';
import { csv, readCsv, writeCsv } from './index.ts';

const values = ({ sheets }: Workbook) => [...sheets[0]!.grid.cells()].map(([row, column, { value }]) => [row, column, value]);

test('quotes hold delimiters, line breaks and doubled quotes', () => {
  expect(values(readCsv('"a,b","say ""hi""","two\nlines"\r\nx,,y'))).toEqual([
    [0, 0, 'a,b'],
    [0, 1, 'say "hi"'],
    [0, 2, 'two\nlines'],
    [1, 0, 'x'],
    [1, 2, 'y'],
  ]);
});

test('text after a closing quote belongs to the field, and a quote inside one is a quote', () => {
  expect(values(readCsv('"a"b,5" pipe'))).toEqual([[0, 0, 'ab'], [0, 1, '5" pipe']]);
});

test('Excel closes a quoted field at the first single quote even when malformed text follows', () => {
  const file = '"Oak" pine "elm",next,"Oak"" pine ""elm"\n"r"s, "r",next,"r""s, ""r"';
  expect(values(readCsv(file))).toEqual([
    [0, 0, 'Oak pine "elm"'], [0, 1, 'next'], [0, 2, 'Oak" pine "elm'],
    [1, 0, 'rs'], [1, 1, ' "r"'], [1, 2, 'next'], [1, 3, 'r"s, "r'],
  ]);
});

test('a quote that never closes takes the rest', () => {
  expect(values(readCsv('a,"b\nc,d'))).toEqual([[0, 0, 'a'], [0, 1, 'b\nc,d']]);
});

test('the delimiter is the one that splits all lines alike', () => {
  expect(findDelimiter('a;b;c\n1,5;2,5;3,5\n')).toBe(';');
  expect(findDelimiter('a\tb\n1\t2\n')).toBe('\t');
  expect(findDelimiter('one column\nof text, with a comma\n')).toBe(',');
  expect(findDelimiter('x|y\n1|2')).toBe('|');
});

test('Excel’s first line says the delimiter', () => {
  expect(values(readCsv('sep=#\r\na#b'))).toEqual([[0, 0, 'a'], [0, 1, 'b']]);
});

test('text in the first cell cannot accidentally declare a delimiter', () => {
  for (const rows of [[['Sep=^'], ['a^b']], [['sep='], ['c', 'd']]]) {
    const first = createWorkbook({ sheets: [{ name: 'S', rows }] });
    expect(values(readCsv(writeCsv(first)))).toEqual(values(first));
  }
});

test('a number format or the delimiter itself can make a first line look like a directive', () => {
  const first = createWorkbook({ sheets: [{ name: 'S', rows: [[{ value: 1, format: { number: '"sep=^"' } }]] }] });
  expect(values(readCsv(writeCsv(first)))).toEqual([[0, 0, 'sep=^']]);
  const second = createWorkbook({ sheets: [{ name: 'S', rows: [['sep', 'x']] }] });
  expect(values(readCsv(writeCsv(second, { delimiter: '=' }), { delimiter: '=' }))).toEqual(values(second));
});

test('fields mean what they would if they were typed', () => {
  const { grid } = readCsv('12,-0.5,1.50,TRUE,2024-01-31,50%,#N/A').sheets[0]!;
  expect([0, 1, 2, 3, 4, 5, 6].map((column) => grid.cell(0, column)?.value)).toEqual([
    12,
    -0.5,
    1.5,
    true, 45322,
    0.5,
    { error: '#N/A' },
  ]);
  expect(grid.cell(0, 2)?.format?.number).toBe('0.00');
  expect(grid.cell(0, 5)?.format?.number).toBe('0%');
});

test('codes that look like numbers stay text', () => {
  expect(values(readCsv('00123,1234567890123456,="42"')).map(([, , value]) => value)).toEqual([
    '00123', '1234567890123456', '42',
  ]);
});

test('formulas are text unless they are asked for', () => {
  expect(readCsv('=1+1').sheets[0]!.grid.cell(0, 0)).toEqual({ value: '=1+1' });
  expect(readCsv('=1+1', { formulas: true }).sheets[0]!.grid.cell(0, 0)).toEqual({ formula: '1+1' });
  expect(readCsv('-A1+2').sheets[0]!.grid.cell(0, 0)).toEqual({ value: '-A1+2' });
});

test('all can be left as text', () => {
  expect(values(readCsv('1,TRUE', { types: 'text' })).map(([, , value]) => value)).toEqual(['1', 'TRUE']);
});

test('numbers are read as the place writes them', () => {
  expect(values(readCsv('1.234,56;31.01.2024', { locale: 'de-DE' })).map(([, , value]) => value)).toEqual([1234.56, 45322]);
});

test('the encoding is found out', () => {
  expect(values(csv.read!(Uint8Array.of(0xff, 0xfe, 0xe9, 0, 0x2c, 0, 0x31, 0)) as Workbook)).toEqual([[0, 0, 'é'], [0, 1, 1]]);
  expect(values(csv.read!(Uint8Array.of(0x63, 0x61, 0x66, 0xe9)) as Workbook)).toEqual([[0, 0, 'café']]);
});

test('cells are written as they are shown, or in full', () => {
  const workbook = readCsv('a,,0.25%\n\n"x,y",TRUE');
  expect(writeCsv(workbook)).toBe('a,,0.25%\r\n,,\r\n"x,y",TRUE,\r\n');
  expect(writeCsv(workbook, { values: 'full', lineEnd: '\n' })).toBe('a,,0.0025\n,,\n"x,y",TRUE,\n');
});

test('a mark goes before what is more than ASCII', () => {
  expect(writeCsv(readCsv('é'))).toBe('\ufeffé\r\n');
  expect(writeCsv(readCsv('é'), { mark: false })).toBe('é\r\n');
});

test('a single column with other delimiters in it stays one', () => {
  const text = writeCsv(readCsv('"a\tb"\n"c\td"\n"e;f"', { delimiter: ',' }));
  expect(values(readCsv(text))).toEqual([[0, 0, 'a\tb'], [1, 0, 'c\td'], [2, 0, 'e;f']]);
});

test('a file with tabs is taken apart at tabs, whatever else is in it', () => {
  expect(findDelimiter('id\twhere\twhat\n1\trow 1, column 1\n2\trow 1, column 2\n', '\t')).toBe('\t');
});

test('a number of more digits than are kept comes back as a number', () => {
  const workbook = createWorkbook({ sheets: [{ name: 'A', rows: [[47213211002947600000, 1e15, -123456789012345680]] }] });
  expect(writeCsv(workbook)).toBe('4.72132110029476E+19,1E+15,-1.23456789012346E+17\r\n');
  expect(writeCsv(workbook, { values: 'full' })).toBe('4.72132110029476E+19,1E+15,-1.2345678901234568E+17\r\n');
  expect(values(readCsv(writeCsv(workbook))).map(([, , value]) => value)).toEqual([4.72132110029476e19, 1e15, -1.23456789012346e17]);
});

test('there is no negative zero', () => {
  for (const column of [0, 1, 2]) expect(Object.is(readCsv('-0,-0.0,-0%').sheets[0]!.grid.cell(0, column)?.value, 0)).toBe(true);
});

test('text that would be a formula gets an apostrophe, if that is asked for', () => {
  const texts = ['=1+1', '+cmd|x', '-1+a', '@SUM(1)', ' =1', '＝1', '\t=1', '-5', '+1 (234) 5', 'a=1'],
    workbook = readCsv(texts.map((text) => `"${text}"`).join('\n'), { types: 'text' });
  expect(
    writeCsv(workbook, { guarded: true, mark: false })
      .split('\r\n')
      .slice(0, -1)
      .map((line) => line.replaceAll('"', '')),
  ).toEqual(["'=1+1", "'+cmd|x", "'-1+a", "'@SUM(1)", "' =1", "'＝1", "'\t=1", '-5', '+1 (234) 5', 'a=1']);
  expect(writeCsv(workbook)).not.toContain("'");
  expect(writeCsv(readCsv('-5'), { guarded: true })).toBe('-5\r\n');
});

test('two cells far apart do not make a file of billions of commas', () => {
  const grid = new GridBuilder();
  for (const [row, column] of [[0, 0], [1_048_575, 16_383]] as const) grid.cell(row, column, { value: 1 });
  expect(writeCsv(createWorkbook({ sheets: [{ name: 'A', grid: grid.build() }] })).length).toBeLessThan(3e6);
});

test('the sheet is called like the file, and what CSV leaves open can be said', async () => {
  const data = new TextEncoder().encode('a;1,5'), book = await read(data, { name: 'x/Sales v1.2.csv', delimiter: ';', locale: 'de-DE' });
  expect([book.sheets[0]!.name, values(book)]).toEqual(['Sales v1.2', [[0, 0, 'a'], [0, 1, 1.5]]]);
  expect(new TextDecoder().decode(await write(book, 'csv', { delimiter: '|', locale: 'de-DE' }))).toBe('a|1,5\r\n');
  expect((await read(data, { name: '.csv' })).sheets[0]!.name).toBe('.csv');
});
