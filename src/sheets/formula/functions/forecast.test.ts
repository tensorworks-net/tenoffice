import { expect, test } from 'vitest';
import { Bench, results } from '../testing.ts';

const row = (values: readonly number[]): string => `{${values.join()}}`;
const value = async (formula: string): Promise<number> => (await results({ [formula]: 0 }))[formula] as number;

const DAYS = Array.from({ length: 12 }, (_, i) => 43888 + i), GROWING = [403, 531, 615, 984, 1254, 1520, 1820, 2251, 2612, 3420, 4189, 5469];

test('a line goes on as in a workbook that Excel calculated', async () => {
  const known = `${row(GROWING)},${row(DAYS)}`;
  expect(await value(`FORECAST.ETS(43900,${known},1,1)`)).toBeCloseTo(6696.401622952164, 8);
  expect(await value(`FORECAST.ETS(43919,${known},1,1)`)).toBeCloseTo(30036.442503265072, 7);
  expect(await value(`FORECAST.ETS.CONFINT(43900,${known},0.95,1,1)`)).toBeCloseTo(456.1316788906406, 8);
  expect(await value(`FORECAST.ETS.CONFINT(43919,${known},0.95,1,1)`)).toBeCloseTo(22145.262561891683, 6);
  expect(await value(`FORECAST.ETS.STAT(${known},1)`)).toBe(0.998);
  expect(await value(`FORECAST.ETS.STAT(${known},2)`)).toBe(0.899);
});

const EARNINGS = [879, 1259, 1230, 1471, 1638, 1371, 1562, 1526, 1125, 1340, 830, 726, 917, 1028, 1449, 1225, 1437, 1637, 1345, 1148, 1075, 928, 852, 752, 989, 1304, 1192, 1265];
const month = (from: number, i: number): number => Math.round((Date.UTC(from, i, 1) - Date.UTC(1899, 11, 30)) / 86_400_000);

test('tdf#165777: the cycle of a monthly series can differ from a calendar year', async () => {
  const known = `${row(EARNINGS)},${row(EARNINGS.map((_, i) => month(2015, i)))}`;
  expect(await value(`FORECAST.ETS.SEASONALITY(${known})`)).toBe(11);
  expect(await value(`FORECAST.ETS(${month(2017, 4)},${known})`)).toBeCloseTo(1461.6320543550978, 9);
  expect(await value(`FORECAST.ETS(${month(2017, 4)},${known},12)`)).toBeCloseTo(1404.150354398638, 9);
  expect(await value(`FORECAST.ETS(${month(2015, 0)},${known})`)).toBeCloseTo(840.0255619163544, 9);
  expect(await value(`FORECAST.ETS.STAT(${known},1)`)).toBe(0.126);
  expect(await value(`FORECAST.ETS.STAT(${known},6)`)).toBeCloseTo(91.89595680225246, 9);
  expect(await value(`FORECAST.ETS.STAT(${known},7)`)).toBeCloseTo(108.40983156346945, 9);
  expect(await value(`FORECAST.ETS.STAT(${known},8)`)).toBe(31);
  expect(await value(`FORECAST.ETS.STAT(${known},9)`)).toBe('#NUM!');
});

test('the recent errors are compared against the preceding steps', async () => {
  const known = `${row([125, 175, 245, 225, 110, 225, 290, 220, 140, 250, 325, 225])},${row(Array.from({ length: 12 }, (_, i) => month(2020, 3 * i)))}`;
  expect(await value(`FORECAST.ETS.SEASONALITY(${known})`)).toBe(4);
  expect(await value(`FORECAST.ETS.STAT(${known},6)/FORECAST.ETS.STAT(${known},4)`)).toBeCloseTo(28.54741 / 0.395707, 3);
});

test('finds the length of a season', async () => {
  const season = (values: readonly number[]) => value(`FORECAST.ETS.SEASONALITY(${row(values)},${row(values.map((_, i) => i))})`);
  expect(await season(GROWING)).toBe(0);
  expect(await season([5500, 4600, 2600, 3880, 5000, 2800, 4500, 5600, 5300, 3400, 2600, 3600])).toBe(4);
  expect(await season([500, 550, 700, 800, 550, 600, 775, 875])).toBe(0);
  expect(await season(Array.from({ length: 35 }, (_, i) => [0, 5, 9, 4, -3, -20, -25][i % 7]! + ((i * 7) % 5)))).toBe(7);
  expect(await season(Array.from({ length: 24 }, (_, i) => 1e6 + [0, 5, 9, 4][i % 4]!))).toBe(4);
  expect(await season([1, 2, 3, 4, 5, 6, 7, 8])).toBe(0);
  expect(await season([3, 3, 3, 3, 3, 3])).toBe(0);
});

test('repeats what repeats', async () => {
  const known = `${row(Array.from({ length: 20 }, (_, i) => [10, 20, 40, 30][i % 4]! + i))},${row(Array.from({ length: 20 }, (_, i) => i))}`;
  expect(await value(`FORECAST.ETS(21,${known})`)).toBeCloseTo(41, 9);
  expect(await value(`FORECAST.ETS(21.5,${known},4)`)).toBeCloseTo(51.5, 9);
  expect(await value(`FORECAST.ETS.CONFINT(21,${known},0.9)`)).toBeCloseTo(0, 9);
  expect(await value(`FORECAST.ETS.MULT(8,{1,2,3,2,4,6,3,6},{0,1,2,3,4,5,6,7},3)`)).toBeGreaterThan(8);
});

test('FORECAST.ETS bounds gaps before interpolation and applies the native missing-sample limit', async () => {
  const series = {
    A1: '=FORECAST.ETS(8,{1,2,5,6,7},{1,2,5,6,7},0)',
    A2: '=FORECAST.ETS(110,{1,2,3,6},{1,2,3,6},0)',
    A3: '=FORECAST.ETS(110,{1,2,3,4},{1,2,3,1E100},0)',
    A4: '=FORECAST.ETS(6,{1,2,3,5},{1,2,3,5},0)',
    A5: '=FORECAST.ETS(6,{1,2,3,4},{1,2,3,4},0.5)',
    A6: '=FORECAST.ETS(6,{1,2,3,4},{1,2,3,4},0,0.5)',
  };
  const excel = await Bench.of({ S: series }), calc = await Bench.of({ S: series }, { dialect: 'opendocument' });
  expect(excel.range('A1', 'A6').flat()).toEqual([8, '#NUM!', '#NUM!', 6, '#NUM!', '#NUM!']);
  expect(calc.range('A1', 'A6').flat()).toEqual(['#VALUE!', '#VALUE!', '#VALUE!', 6, '#NUM!', 6]);
  const missing = '{1,2,3,16,17,18,19,20},{1,2,3,6,7,8,9,10}';
  const samples = await Bench.of({ S: {
    A1: `=FORECAST.ETS(4,${missing},0)`, A2: `=FORECAST.ETS(5,${missing},0)`, A3: `=FORECAST.ETS(5,${missing},0,0)`,
  } }, { dialect: 'opendocument' });
  expect(samples.range('A1', 'A3').flat()).toEqual([9.5, 9.5, 0]);
});

test('FORECAST.ETS.CONFINT sums uncertainty even for very distant dates', async () => {
  const known = `${row(GROWING)},${row(DAYS)}`;
  // Excel 2021, one million time steps past the last date.
  expect(await value(`FORECAST.ETS.CONFINT(1043899,${known},0.95,0)/236749841755.8537`)).toBeCloseTo(1, 10);
  expect(await value(`FORECAST.ETS.CONFINT(1E50,${known},0.95,0)`)).toBeGreaterThan(1e76);
  expect(await value(`FORECAST.ETS.CONFINT(43900,${known},0,0)`)).toBe(0);
});

test('Excel forecasts dates within a series from the fitted line, including fractional steps', async () => {
  const known = '{3,5,7,11},{1,2,3,4}';
  expect(await value(`FORECAST.ETS(1,${known},0)`)).toBeCloseTo(2.68845162692857, 11);
  expect(await value(`FORECAST.ETS(2.5,${known},0)`)).toBeCloseTo(6.650859983107143, 11);
  expect(await value(`FORECAST.ETS(4,${known},0)`)).toBeCloseTo(10.613268339285714, 11);
  expect(await value(`FORECAST.ETS.STAT(${known},3,0)`)).toBeCloseTo(0, 13);
  const calc = await Bench.of({ S: { A1: `=FORECAST.ETS(1,${known},0)`, A2: '=FORECAST.ETS.SEASONALITY({3,3,3,3},{1,2,3,4})' } }, { dialect: 'opendocument' });
  expect([calc.at('A1'), calc.at('A2')]).toEqual([3, 1]);
});

test('the error statistics use the recent tail on long series and all samples on short series', async () => {
  const known = `${row(GROWING)},${row(DAYS)}`;
  expect(await value(`FORECAST.ETS.STAT(${known},6,0)`)).toBeCloseTo(253.62036149470805, 9);
  expect(await value(`FORECAST.ETS.STAT(${known},7,0)`)).toBeCloseTo(338.57752171794516, 9);
  expect(await value('FORECAST.ETS.STAT({1,3,9,3,2,1,5,10},{1,2,3,4,5,6,7,8},6,0)')).toBeCloseTo(2.2809498649161735, 9);
});

test('a fitted model follows edits to either range and stays separate from other options and sheets', async () => {
  const data = {
    A1: 1, A2: 2, A3: 3, A4: 4, B1: 3, B2: 5, B3: 7, B4: 11, C1: 5,
    D1: '=FORECAST.ETS(C1,B1:B4,A1:A4,0)', D2: '=FORECAST.ETS(C1+1,B1:B4,A1:A4,0)',
    D3: '=FORECAST.ETS.CONFINT(C1,B1:B4,A1:A4,0.95,0)', D4: '=FORECAST.ETS.STAT(B1:B4,A1:A4,1,0)',
    E1: '=FORECAST.ETS(C1,B1:B4,A1:A4,0,0)', E2: '=FORECAST.ETS(C1,B1:B4,T!A1:A4,0)',
    E3: '=FORECAST.ETS(C1,A1:A4,B1:B4,0)', E4: '=FORECAST.ETS(C1,B1:B4,A1:A4,2)',
  };
  const book = await Bench.of({ S: data, T: { A1: 1, A2: 2, A3: 3, A4: 4 } });
  expect(book.at('D1')).toBeCloseTo(13.254873910071428, 11);
  for (const [sheet, cells] of [[0, { B4: 9 }], [0, { C1: 6, A4: 5 }], [1, { A4: 5 }], [0, { B2: 25 }]] as const) {
    await book.set(cells, sheet);
    const fresh = await Bench.of(book.workbook.sheets);
    expect(book.range('D1', 'E4')).toEqual(fresh.range('D1', 'E4'));
  }
});

test('Calc and Excel have different starting conditions and weights on the same tdf#165777 history', async () => {
  const known = `${row(EARNINGS)},${row(EARNINGS.map((_, i) => month(2015, i)))},`;
  const next = month(2017, 4);
  const cases = {
    A1: `=FORECAST.ETS(${next},${known}1)`, A2: `=FORECAST.ETS.MULT(${next},${known}1)`,
    A3: `=FORECAST.ETS.STAT(${known}1)`, A4: `=FORECAST.ETS.STAT(${known}2)`,
    A5: `=FORECAST.ETS.STAT(${known}3)`, A6: `=FORECAST.ETS.STAT(${known}8)`,
    A7: `=FORECAST.ETS.STAT(${known}9)`, A8: `=FORECAST.ETS.STAT(${known}6)`,
  };
  const calc = await Bench.of({ S: cases }, { dialect: 'opendocument' });
  expect(calc.at('A1')).toBeCloseTo(1481.62961647727, 9);
  expect(calc.at('A2')).toBeCloseTo(1471.31616005407, 9);
  expect(calc.range('A3', 'A7').flat()).toEqual([0, 0.125, 0.81640625, 1, 11]);
  expect(calc.at('A8')).toBeCloseTo(77.7346775042088, 9);
});

test('Calc uses whole periods of differences, seasonal effects and independent trend and seasonal gains', async () => {
  const known = '{2,4,7,8,11},{1,2,3,4,5}';
  expect(await value(`FORECAST.ETS.ADD(6,${known})`)).toBe(12.5);
  expect(await value(`FORECAST.ETS.ADD(6,${known},0)`)).toBe(13.25);
  expect(await value(`FORECAST.ETS.MULT(6,${known})`)).toBeCloseTo(11.908196123559, 11);
  expect(await value(`FORECAST.ETS.STAT.MULT(${known},2)`)).toBe(0.3818359375);
  expect(await value(`FORECAST.ETS.STAT.ADD(${known},9)`)).toBe(2);
  expect(await value('FORECAST.ETS.STAT.ADD({3,5,7,11},{1,2,3,4},1,0)')).toBe(0.2548828125);
  expect(await value('FORECAST.ETS.ADD(5,{3,5,7,11},{1,2,3,4},0)')).toBeCloseTo(13.3191026865194, 11);
  expect(await value('FORECAST.ETS.ADD(5,{1,2},{1,2})')).toBe('#VALUE!');
  expect(await value('FORECAST.ETS.ADD(5,{1,-1,1,-1},{1,2,3,4},2)')).toBe('#DIV/0!');
  expect(await value('FORECAST.ETS.STAT.ADD({4,6,5,7,8},{2,4,3,5,6},8,0)')).toBe(1);
  expect(await value('FORECAST.ETS.STAT.ADD({2,4,5,6,7},{2,4,5,6,7},8,0)')).toBe(1);
});

test('Calc double smoothing interpolates confidence widths without walking the timeline', async () => {
  const known = '{3,5,7,11},{1,2,3,4}';
  expect(await value(`FORECAST.ETS.PI.ADD(5,${known},0.95,0)`)).toBeCloseTo(1.60651357050233, 11);
  expect(await value(`FORECAST.ETS.PI.ADD(6.25,${known},0.95,0)`)).toBeCloseTo(2.92270941481646, 11);
  expect(await value(`FORECAST.ETS.PI.MULT(100,${known},0.95,0)`)).toBeCloseTo(132.352123797043, 9);
  expect(await value(`FORECAST.ETS.PI.ADD(1E30,${known},0.95,0)`)).toBeGreaterThan(1e30);
  expect(await value('FORECAST.ETS.PI.ADD(49,{3,5,7,11},{6,12,18,24},0.95,0)')).toBeCloseTo(6.52069947873916, 11);
});
