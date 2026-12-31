import { expect, test } from 'vitest';
import { Calculation } from './calculation.ts';
import { Bench, workbookOf } from './testing.ts';
import type { Area, Value } from './values.ts';

test('running totals preserve the order of additions, skip text and logical cells and distinguish starting rows', async () => {
  const bench = await Bench.of({ S: {
    A1: 1e16, A64: 'one', A65: -1e16, A66: 1, A128: true, A129: 4, A1048576: -2,
    B1: '=SUM(A:A)', B2: '=SUM(A1:A128)', B3: '=SUM(A1:A129)', B4: '=SUM(A66:A1048576)',
    C1: '=AVERAGE(A:A)', C2: '=MAX(A66:A1048576)', C3: '=MIN(A66:A1048576)', C4: '=SUM(A1:A65)',
  } });
  expect(bench.range('B1', 'C4')).toEqual([[3, 0.6], [1, 4], [5, -2], [3, 0]]);
  await bench.set({ A65: 5, A1: null, A129: '=A66*3' });
  expect(bench.range('B1', 'C4')).toEqual([[7, 1.75], [6, 3], [9, -2], [2, 5]]);
});

test('the first error of a series affects only totals containing it, including after edits', async () => {
  const bench = await Bench.of({ S: {
    A1: 8, A90: 3, A100: '=1/0', A130: '=NA()', B1: '=MAX(A:A)', B2: '=SUM(A1:A99)', B3: '=AVERAGE(A1:A120)', B4: '=MIN(A101:A200)',
  } });
  expect(bench.range('B1', 'B4')).toEqual([['#DIV/0!'], [11], ['#DIV/0!'], ['#N/A']]);
  await bench.set({ A100: 4 });
  expect(bench.range('B1', 'B4')).toEqual([['#N/A'], [11], [5], ['#N/A']]);
  await bench.set({ A130: 0 });
  expect(bench.range('B1', 'B4')).toEqual([[8], [11], [5], [0]]);
});

test('filling a SUM down a column does not read all the earlier cells each time, in either direction', async () => {
  class Counting extends Calculation {
    visits = 0;
    override each(area: Area, visit: (value: Value, row: number, column: number) => boolean | void): void {
      super.each(area, (value, row, column) => {
        this.visits++;
        return visit(value, row, column);
      });
    }
  }
  const rows = 2000;
  for (const reverse of [true, false]) {
    const cells: Record<string, string | number> = {};
    for (let r = 1; r <= rows; r++) {
      cells[`A${r}`] = r;
      cells[`B${r}`] = `=SUM($A$1:A${reverse ? rows + 1 - r : r})`;
    }
    const calculation = new Counting(workbookOf({ S: cells }));
    await calculation.finish();
    expect(calculation.value(0, reverse ? 0 : rows - 1, 1)).toBe(rows * (rows + 1) / 2);
    expect(calculation.visits).toBeLessThan(rows * 65);
  }
});
