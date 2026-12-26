// What Excel 2021 wants of a file beyond what the documents say: without it the file is not opened, or something is shown otherwise.
import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { createWorkbook, read, write, type NewSheet, type Workbook } from '../index.ts';

const book = (sheet: Omit<NewSheet, 'name'>, more: Partial<Workbook> = {}): Workbook =>
  ({ ...createWorkbook({ sheets: [{ name: 'S', ...sheet }] }), ...more });
const partOf = async (workbook: Workbook, part: string): Promise<string> =>
  new TextDecoder().decode(Package.read(await write(workbook)).data(part));
const SHEET = '/xl/worksheets/sheet1.xml';

test('a height for all rows that somebody chose says so, or Excel measures the default font', async () => {
  const withDefaults = (defaults: NonNullable<Workbook['sheets'][number]['defaults']>): Workbook => book({ rows: [[1]], defaults });
  const written = async (workbook: Workbook): Promise<string | undefined> => /<sheetFormatPr[^>]*>/.exec(await partOf(workbook, SHEET))?.[0];
  const chosen = withDefaults({ rowHeight: 24, custom: true }), usual = withDefaults({ rowHeight: 14.4 });
  expect(await written(chosen)).toBe('<sheetFormatPr defaultRowHeight="24" customHeight="1"/>');
  expect(await written(usual)).toBe('<sheetFormatPr defaultRowHeight="14.4"/>');
  for (const format of ['xlsx', 'xlsb', 'xls'] as const) {
    expect((await read(await write(chosen, format))).sheets[0]!.defaults, format).toMatchObject({ rowHeight: 24, custom: true });
    expect((await read(await write(usual, format))).sheets[0]!.defaults, format).not.toHaveProperty('custom');
  }
});
