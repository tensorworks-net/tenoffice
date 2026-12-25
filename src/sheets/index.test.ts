import { expect, test } from 'vitest';
import { createWorkbook, gridOf, read, write, type WorkbookFormat } from './index.ts';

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
  expect(said).toEqual(['1 formulas have no result yet and are left empty: see calculate']);
});
