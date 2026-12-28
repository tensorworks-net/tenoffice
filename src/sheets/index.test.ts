import { expect, test } from 'vitest';
import { createWorkbook, gridOf, read, write, type NewSheet, type WorkbookFormat } from './index.ts';
import { savedAs } from './files.ts';
import { recordsOf } from './lotus/testing.ts';

const workbook = createWorkbook({
  sheets: [
    {
      name: 'Data',
      grid: gridOf({
        cells: [
          [0, 0, { value: 'x' }],
          [0, 1, { value: 12 }],
          [1, 0, { value: 'y, z' }],
          [1, 1, { value: 3.5 }],
        ],
      }),
    },
  ],
});

test.each<WorkbookFormat>(['xlsx', 'xlsm', 'xltx', 'xltm', 'xml-excel2003', 'csv', 'tsv', 'html', 'slk', 'dif'])(
  '%s is written, recognized and read again',
  async (format) => {
    const again = await read(await write(workbook, format), { name: `a.${format}` });
    expect([...again.sheets[0]!.grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([
      [0, 0, 'x'],
      [0, 1, 12],
      [1, 0, 'y, z'],
      [1, 1, 3.5],
    ]);
  },
);

test('what is no workbook is refused', async () => {
  await expect(read(new TextEncoder().encode('{\\rtf1 hello}'))).rejects.toThrow('no workbook');
});

test('a name can say what the content does not', async () => {
  expect(
    (await read(new TextEncoder().encode('1\0,2\0,NAME\0,ANOTHER NAME\n'), { name: 'odd.csv' })).sheets[0]!.grid.cell(0, 1)
      ?.value,
  ).toBe(2);
});

test('files that are read go by all of their names', async () => {
  const slk = await write(workbook, 'slk'), xls = await write(workbook, 'xls'), wk1 = recordsOf([0x00, (out) => out.u16(0x0406)], [0x0d, (out) => out.u8(0xff).u16(0).u16(0).u16(12)], [0x01]);
  const files: readonly (readonly [string, Uint8Array | string, unknown])[] = [
    ['a.sylk', slk, 'x'], ['a.xlw', xls, 'x'], ['a.wk1', wk1, 12], ['a.123', wk1, 12], ['a.csv', wk1, 12], ['a.prn', 'Chair   12\nTable    9\n', 'Chair'], ['a.txt', 'socialcalc:version:1.0\ncell:A1:v:1\n', 1], ['a.xls', '# Costs\n\n- wood\n', '# Costs'],
  ];
  for (const [name, data, first] of files) expect((await read(typeof data === 'string' ? new TextEncoder().encode(data) : data, { name })).sheets[0]!.grid.cell(0, 0)?.value, name).toBe(first);
  // Those that are only read have nothing to save them as.
  const saved = (await savedAs()).map(({ id }) => id);
  for (const id of ['lotus', 'quattro', 'eth', 'prn']) expect(saved).not.toContain(id);
  await expect(write(workbook, 'lotus')).rejects.toMatchObject({ name: 'DocumentError', reason: 'unsupported' });
});

test('a password is asked for if one was given', async () => {
  const data = await write(workbook, 'xlsx', { password: 'secret' });
  await expect(read(data)).rejects.toThrow('password');
  expect((await read(data, { password: 'secret' })).sheets[0]!.grid.cell(0, 1)?.value).toBe(12);
  await expect(write(workbook, 'csv', { password: 'secret' })).rejects.toThrow('cannot have a password');
});

test('formulas that nobody has worked out are said to be missing where only results are written', async () => {
  const workbook = createWorkbook({ sheets: [{ name: 'S', rows: [[1, { formula: 'A1+1' }, { formula: 'A1+2', value: 3 }]] }] });
  const said: string[] = [], options = { onWarning: ({ message }: { readonly message: string }) => said.push(message) };
  await write(workbook, 'xlsx', options);
  expect(said).toEqual([]);
  expect(new TextDecoder().decode(await write(workbook, 'csv', options))).toBe('1,,3\r\n');
  expect(said).toEqual(['Formulas of which only the results are written: 1', '1 formulas have no result yet and are left empty: see calculate']);
});

test('no file is read with merged cells that overlap, which Excel would not open again as .xlsx', async () => {
  const book = createWorkbook({ sheets: [{ name: 'One', merges: ['C1:D3', 'B2:C2', 'A5:B5', 'A5:E5'] }] });
  for (const format of ['xls', 'xlsx', 'xlsb', 'ods'] as const) expect((await read(await write(book, format)))!.sheets[0]!.merges, format).toEqual(['C1:D3', 'A5:B5']);
});

test('a format that has only the values of one sheet says once what it leaves out, and nothing if that is nothing', async () => {
  const said = async (sheets: readonly NewSheet[], format: WorkbookFormat): Promise<string[]> => {
    const messages: string[] = [];
    await write(createWorkbook({ sheets }), format, { onWarning: ({ message }) => messages.push(message) });
    return messages;
  };
  const values: NewSheet = { name: 'Values', cells: { A1: 'x', A2: 1.5, A3: { value: 46_000, format: { number: 'yyyy-mm-dd' } } } };
  expect(await said([values, { name: 'Empty' }], 'csv')).toEqual([]);
  const rich: NewSheet = {
    name: 'Rich', merges: ['C1:D1'], cells: { A1: { value: 'x', format: { font: { bold: true } } }, A2: { value: 'y', format: { font: { bold: true } } }, B1: { formula: '1+1', value: 2 } },
    comments: [{ id: 'c', cell: 'A1', text: { blocks: [] } }],
  };
  expect(await said([rich, values, { name: 'Empty' }, { ...values, name: 'More' }], 'csv')).toEqual([
    'Sheets that are left out, for this format has only one: 2', 'Formulas of which only the results are written: 1',
    'This format has only the values of cells. Left out: looks of cells, merged cells, comments',
  ]);
  expect(await said([rich, values], 'html')).toEqual(['Formulas of which only the results are written: 1']);
  expect(await said([rich, values], 'slk')).toEqual(['Sheets that are left out, for this format has only one: 1']);
  expect(await said([rich, values], 'xlsx')).toEqual([]);
});
