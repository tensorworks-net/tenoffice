// The workbooks in examples/sheets: files that open again as what they were, with the results of their formulas.
import { expect, test } from 'vitest';
import { budget } from '../examples/sheets/budget.ts';
import { sheetOfSales } from '../examples/sheets/export.ts';
import { invoice } from '../examples/sheets/invoice.ts';
import { loan } from '../examples/sheets/loan.ts';
import { openOrders } from '../examples/sheets/orders.ts';
import { report } from '../examples/sheets/report.ts';
import { timesheet } from '../examples/sheets/timesheet.ts';
import { calculate } from '../src/sheets/formula/index.ts';
import { read, write, type Workbook } from '../src/sheets/index.ts';

// But for what the file said of its fonts, for the XML of pivot tables and their data, and the ids by which series of charts
// find their plots.
const plain = ({ kept: _, fonts: _fonts, ...workbook }: Workbook): unknown =>
  JSON.parse(
    JSON.stringify(workbook, (key, value: unknown) =>
      key === 'plot' || key === 'xml' || key === 'records' || (key === 'id' && value === 'p0') ? undefined : value,
    ).replaceAll('"plots":[{"id":"1",', '"plots":[{'),
  );

test.each(Object.entries({ invoice, budget, openOrders, loan, timesheet, report, sales: sheetOfSales(500) }))(
  '%s',
  async (_, workbook) => {
    const again = await read(await write(workbook));
    expect(plain(again)).toEqual(plain(workbook));
    expect(plain(await read(await write(again)))).toEqual(plain(again));
    expect(plain(await calculate(again, { all: true }))).toEqual(plain(again));
  },
  60_000,
);

test('what they come to', () => {
  const at = ({ sheets: [sheet] }: Workbook, row: number, column: number) => sheet!.grid.cell(row, column)?.value;
  expect(at(invoice, 15, 3)).toBe(7888.2);
  expect(at(budget, 14, 13)).toBe(16_530);
  expect(at(openOrders, 11, 4)).toBe(31_825);
  expect(at(loan, 8, 2)).toBeCloseTo(2682.56);
  expect(at(report, 30, 5)).toBe(22_606_491.75);
  expect(at(timesheet, 33, 5)).toBeCloseTo(79.5 / 24);
});
