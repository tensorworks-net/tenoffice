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

class Counting extends Calculation {
  visits = 0;
  override each(area: Area, visit: (value: Value, row: number, column: number) => boolean | void): void {
    super.each(area, (value, row, column) => {
      this.visits++;
      return visit(value, row, column);
    });
  }
}

test('filling a SUM down a column does not read all the earlier cells each time, in either direction', async () => {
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

test('running counts cross errors, distinguish empty strings and still report the first error to SUM', async () => {
  // Excel 16.0 build 20326 counts an empty string for COUNTA and COUNTBLANK, but not for COUNTIF("=").
  const bench = await Bench.of({ S: {
    A1: 5, A3: '=""', A5: true, A7: '=1/0', A9: 'Some text', A11: '=NA()', A70: 7,
    B1: '=COUNT(A1:A100)', B2: '=COUNTA(A1:A100)', B3: '=COUNTBLANK(A1:A100)',
    C1: '=COUNTIF(A1:A100,"=")', C2: '=COUNTIF(A1:A100,"<>")', C3: '=COUNTIF(A1:A100,"")',
    D1: '=COUNTIFS(A1:A100,"=")', D2: '=COUNTIFS(A1:A100,"<>")', D3: '=COUNTIFS(A1:A100,"")',
    E1: '=SUM(A1:A100)', E2: '=SUM(A8:A100)', E3: '=COUNT((A1:A100,A1:A69))',
  } });
  expect(bench.range('B1', 'E3')).toEqual([[2, 93, 93, '#DIV/0!'], [7, 7, 7, '#N/A'], [94, 94, 94, 3]]);
  await bench.set({ A3: null, A7: 1, A9: '=""', A11: 2 });
  expect(bench.range('B1', 'E3')).toEqual([[4, 94, 94, 15], [6, 6, 6, 9], [95, 95, 95, 7]]);
});

test('running counts share a sparse column in both directions', async () => {
  for (const reverse of [true, false]) {
    const cells: Record<string, string | number> = {};
    for (let row = 1; row <= 1000; row++) {
      const end = reverse ? 1001 - row : row;
      if (row % 4) cells[`A${row}`] = row % 2 ? row : '=""';
      cells[`B${row}`] = `=COUNT(A$1:A${end})`;
      cells[`C${row}`] = `=COUNTA(A$1:A${end})`;
      cells[`D${row}`] = `=COUNTBLANK(A$1:A${end})`;
      cells[`E${row}`] = `=COUNTIF(A$1:A${end},"=")`;
    }
    const calc = new Counting(workbookOf({ S: cells }));
    await calc.finish();
    expect([1, 2, 3, 4].map((c) => calc.value(0, reverse ? 0 : 999, c))).toEqual([500, 750, 500, 250]);
    expect(calc.visits).toBeLessThan(150_000);
  }
});

test('counts also cover repeated array values and use the workbook epoch for direct text dates', async () => {
  const bench = await Bench.of({ S: {
    A1: 5, B1: '#=COUNT(A:A+1)', B2: '#=COUNTA(IF(A:A>0,1,""))', B3: '#=COUNT(IF(A:A>0,1,""))',
    B4: '=COUNT("1900-01-01","1900-02-29","1904-01-01")', B5: '=COUNT(1,"2",FALSE(),,NA())',
  } }, { calculation: { date1904: true } });
  expect(bench.range('B1', 'B5')).toEqual([[1048576], [1048576], [1], [1], [4]]);
});

test('logical counts include Booleans, omit text in ranges and keep error precedence through edits', async () => {
  const bench = await Bench.of({ S: {
    A1: 'TRUE', A64: true, A65: -2, A66: 0, A103: false, A110: '=1/0', A115: '=NA()', A190: 3,
    B1: '=AND(A1:A65)', B2: '=OR(A66:A109)', B3: '=XOR(A1:A100)', B4: '=XOR(A1:A100,TRUE)',
    C1: '=COUNTA(A:A)', C2: '=OR(A:A)', C3: '=AND(A:A,NA())', C4: '=XOR(A111:A200)',
    D1: '=AND(A1:A63)', D2: '=OR((A1:A65,A110:A200))', D3: '=XOR(A1:A100,"true")', D4: '=XOR(A1:A100,A1:A100)',
  } });
  expect(bench.range('B1', 'D4')).toEqual([
    [true, 8, '#VALUE!'], [false, '#DIV/0!', '#DIV/0!'], [false, '#N/A', true], [true, '#N/A', false],
  ]);
  await bench.set({ A65: false, A110: -1, A115: null });
  expect(bench.range('B1', 'D4')).toEqual([
    [false, 7, '#VALUE!'], [false, true, true], [true, '#N/A', false], [false, true, false],
  ]);
});

test('logical functions share repeated and growing ranges, and count the unstored part of a matrix once', async () => {
  const cells: Record<string, string | number> = {
    F1: '#=XOR(A:A=0)', F2: '#=AND(A:A>=0)', F3: '#=OR(A:A<0)', F4: '#=XOR(A:A+1)',
  };
  for (let r = 1; r <= 1000; r++) {
    cells[`A${r}`] = r % 3;
    cells[`B${r}`] = `=XOR($A$1:$A$30000,A${r})`;
    cells[`C${r}`] = `=AND(A$1:A${1001 - r})`;
    cells[`D${r}`] = `=OR(A$1:A${r})`;
    cells[`E${r}`] = `=XOR(A$1:A${r})`;
  }
  const calc = new Counting(workbookOf({ S: cells }));
  await calc.finish();
  expect([1, 2, 3, 4].map((c) => calc.value(0, 0, c))).toEqual([false, false, true, true]);
  expect([1, 2, 3, 4].map((c) => calc.value(0, 999, c))).toEqual([false, true, true, true]);
  expect([0, 1, 2, 3].map((r) => calc.value(0, r, 5))).toEqual([true, true, false, false]);
  expect(calc.visits).toBeLessThan(200_000);
});
