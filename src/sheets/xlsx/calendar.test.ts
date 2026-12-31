import { expect, test } from 'vitest';
import { readZip } from '../../core/package/zip.ts';
import { createWorkbook } from '../create.ts';
import { results, sheetOf } from '../formula/testing.ts';
import { read, write } from '../index.ts';
import { readFormula, writeReadable } from './formula.ts';

// Evaluate the Excel expression directly, independently of restoring the source spelling.
// Excel 16.0 build 20326 recalculated the same 7,766 controls for each date system.
test.each([false, true])('calendar add-ins exported to Excel (1904 dates %s)', async (date1904) => {
  const first = date1904 ? -1462 : 0;
  const cases = {
    'WEEKS(A1,A2,0)': 0, 'WEEKS(A1,A2,1)': 1, 'WEEKS(A2,A1,1)': -1,
    'WEEKS(A1,A2,)': '#VALUE!', 'WEEKS(A1,A2,#VALUE!)': '#VALUE!', 'WEEKS(A1,A2,7)': '#VALUE!',
    'MONTHS(A1,A2,1)': 1, 'MONTHS(A1,A2,0)': 0, 'MONTHS(A4,A3,1)': -1, 'MONTHS(A4,A3,0)': 0,
    'YEARS(A1,A2,1)': 1, 'YEARS(A1,A2,0)': 0, 'YEARS(A1,DATE(2300,1,1),1)': 401,
    'DAYSINMONTH(A3)': 31, 'DAYSINMONTH(A4)': 28, 'DAYSINYEAR(A3)': 365,
    'ISLEAPYEAR(DATE(2000,2,1))': 1, 'WEEKSINYEAR(DATE(2020,3,1))': 53,
    'DAYSINMONTH(A5)': '#VALUE!', 'WEEKS(A1,A2,ISLEAPYEAR(A3))': 0,
  };
  const visible: Record<string, string | number> = {};
  for (const [formula, expected] of Object.entries(cases)) {
    const file = writeReadable(formula, { date1904 });
    expect(file).toContain('_xlfn.LET(');
    expect(readFormula(file, date1904)).toBe(formula);
    visible[file.replace(/_xl(?:fn|pm)\./g, '')] = expected;
  }
  const cells = { A1: first + 1, A2: first + 2, A3: first + 32, A4: first + 60, A5: first - 693595 };
  expect(await results(visible, cells, { calculation: { date1904 } })).toEqual(visible);
});

test('changing an Excel expression or the workbook epoch keeps the edited calculation', () => {
  const file = writeReadable('WEEKS(A1,B1,1)', { fromOdf: true });
  expect(readFormula(file.replace('TRUNC(A1)', 'TRUNC(A3)'))).toBe('WEEKS(A3,B1,1)');
  expect(readFormula(file.replace('+5)', '+6)'))).toContain('+6)');
  expect(readFormula(file, true)).toContain('LET(');
  expect(writeReadable('LET(WEEKS,LAMBDA(x,x+1),WEEKS(A1))', { date1904: false })).not.toContain('_tw');
  expect(writeReadable('WEEKS(A1,B1,0)', { macros: true, date1904: false })).toBe('WEEKS(A1,B1,0)');
});

test('cell and defined name keep working through a second XLSX save while named functions stay local', async () => {
  const formula = 'WEEKS(A1,B1,1)';
  const book = {
    ...createWorkbook(), calculation: { date1904: true }, names: [{ name: 'MySpan', formula }],
    sheets: [sheetOf('Data', { A1: 0, B1: 5, C1: { formula } })],
  };
  const first = await write(book, 'xlsx');
  for (const file of [first, await write(await read(first), 'xlsx')]) {
    const zip = readZip(file), saved = await read(file);
    for (const path of ['xl/worksheets/sheet1.xml', 'xl/workbook.xml'])
      expect(new TextDecoder().decode(zip.get(path)!.read())).toContain('_xlfn.LET(_xlpm._twWEEKS');
    expect(saved.sheets[0]!.grid.cell(0, 2)?.formula).toBe(formula);
    expect(saved.names[0]!.formula).toBe(formula);
  }
  const local = await write({ ...book, names: [{ name: 'Weeks', formula: 'LAMBDA(x,y,z,x+y+z)' }] }, 'xlsx');
  expect(new TextDecoder().decode(readZip(local).get('xl/worksheets/sheet1.xml')!.read())).toContain('<f>WEEKS(A1,B1,1)</f>');
});
