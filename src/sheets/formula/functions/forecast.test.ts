import { expect, test } from 'vitest';
import { results } from '../testing.ts';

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

test('seasons of months, which are not all as long, near Excel', async () => {
  const known = `${row(EARNINGS)},${row(EARNINGS.map((_, i) => month(2015, i)))}`;
  expect(await value(`FORECAST.ETS.SEASONALITY(${known})`)).toBe(12);
  expect(await value(`FORECAST.ETS(${month(2017, 4)},${known})/1461.632`)).toBeCloseTo(1, 1);        // Excel: 1461.632
  expect(await value(`FORECAST.ETS.STAT(${known},8)`)).toBe(31);
});

test('statistics are of the last season, against the steps before it', async () => {
  const known = `${row([125, 175, 245, 225, 110, 225, 290, 220, 140, 250, 325, 225])},${row(Array.from({ length: 12 }, (_, i) => month(2020, 3 * i)))}`;
  expect(await value(`FORECAST.ETS.SEASONALITY(${known})`)).toBe(4);
  expect(await value(`FORECAST.ETS.STAT(${known},6)/FORECAST.ETS.STAT(${known},4)`)).toBeCloseTo(28.54741 / 0.395707, 3);
});

test('finds the length of a season', async () => {
  const season = (values: readonly number[]) => value(`FORECAST.ETS.SEASONALITY(${row(values)},${row(values.map((_, i) => i))})`);
  expect(await season(GROWING)).toBe(1);
  expect(await season([5500, 4600, 2600, 3880, 5000, 2800, 4500, 5600, 5300, 3400, 2600, 3600])).toBe(4);
  expect(await season([500, 550, 700, 800, 550, 600, 775, 875])).toBe(4);
  expect(await season(Array.from({ length: 35 }, (_, i) => [0, 5, 9, 4, -3, -20, -25][i % 7]! + ((i * 7) % 5)))).toBe(7);
  expect(await season(Array.from({ length: 24 }, (_, i) => 1e6 + [0, 5, 9, 4][i % 4]!))).toBe(4);
  expect(await season([1, 2, 3, 4, 5, 6, 7, 8])).toBe(1);
  expect(await season([3, 3, 3, 3, 3, 3])).toBe(1);
});

test('repeats what repeats', async () => {
  const known = `${row(Array.from({ length: 20 }, (_, i) => [10, 20, 40, 30][i % 4]! + i))},${row(Array.from({ length: 20 }, (_, i) => i))}`;
  expect(await value(`FORECAST.ETS(21,${known})`)).toBeCloseTo(41, 9);
  expect(await value(`FORECAST.ETS(21.5,${known},4)`)).toBeCloseTo(51.5, 9);
  expect(await value(`FORECAST.ETS.CONFINT(21,${known},0.9)`)).toBeCloseTo(0, 9);
  expect(await value(`FORECAST.ETS.MULT(8,{1,2,3,2,4,6,3,6},{0,1,2,3,4,5,6,7},3)`)).toBeGreaterThan(8);
});
