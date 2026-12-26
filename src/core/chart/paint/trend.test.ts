import { describe, expect, test } from 'vitest';
import type { Trendline } from '../model.ts';
import { equationParts, rSquaredText, trendlineName, trendOf } from './trend.ts';

const at = (f: (x: number) => number, count = 6): [number, number][] => Array.from({ length: count }, (_, i) => [i + 1, f(i + 1)]);
const equation = (line: Trendline, data: [number, number][]): string => equationParts(trendOf(line, data)!, undefined, {}).map(({ text, raised }) => (raised ? `^${text}` : text)).join('');

describe('equations', () => {
  test.each<[Trendline, (x: number) => number, string]>([
    [{ type: 'linear' }, (x) => 2 * x - 3, 'y = 2x - 3'],
    [{ type: 'linear', intercept: 0 }, (x) => 2 * x, 'y = 2x'],
    [{ type: 'polynomial', order: 2 }, (x) => x * x - 4 * x + 0.5, 'y = x^2 - 4x + 0.5'],
    [{ type: 'logarithmic' }, (x) => 3 * Math.log(x) + 1, 'y = 3ln(x) + 1'],
    [{ type: 'exponential' }, (x) => 2 * Math.exp(0.5 * x), 'y = 2e^0.5x'],
    [{ type: 'power' }, (x) => 3 * x ** 2, 'y = 3x^2'],
  ])('%o', (line, f, expected) => {
    expect(equation(line, at(f))).toBe(expected);
    expect(trendOf(line, at(f))!.rSquared).toBeCloseTo(1, 9);
  });

  test('of years, to the sixth power, still go through the points', () => {
    const data = Array.from({ length: 12 }, (_, i): [number, number] => [2010 + i, Math.sin(i) * 10]), trend = trendOf({ type: 'polynomial', order: 6 }, data)!;
    expect(trend.rSquared).toBeGreaterThan(0.5);
    expect(trend.points.every(([, y]) => Math.abs(y) < 50)).toBe(true);
  });
});

test('a number format is for the factors and what is in the power, not for the powers of a polynomial', () => {
  const parts = (line: Trendline, f: (x: number) => number): string[] =>
    equationParts(trendOf(line, at(f))!, '0.0', { formatNumber: (value) => value.toFixed(1) }).map(({ text }) => text);
  expect(parts({ type: 'polynomial', order: 2 }, (x) => x * x + 4)).toEqual(['y = ', '1.0x', '2', ' + 4.0']);
  expect(parts({ type: 'power' }, (x) => 3 * x ** 2)).toEqual(['y = ', '3.0x', '2.0']);
});

test('how well it fits', () => expect(rSquaredText(trendOf({ type: 'linear' }, [[1, 1], [2, 3], [3, 2]])!, undefined, {})).toBe('R² = 0.25'));

test('a moving average starts when there are enough points', () => {
  expect(trendOf({ type: 'movingAverage', period: 3 }, at((x) => x * 3))!.points).toEqual([[3, 6], [4, 9], [5, 12], [6, 15]]);
});

test('it goes on beyond the points', () => {
  const { points } = trendOf({ type: 'linear', forward: 2, backward: 0.5 }, at((x) => x))!;
  expect([points[0]![0], points.at(-1)![0]]).toEqual([0.5, 8]);
});

test('no logarithms of what is not positive', () => {
  expect(trendOf({ type: 'exponential' }, [[1, -1], [2, 3]])).toBeUndefined();
  expect(trendOf({ type: 'power' }, [[0, 1], [2, 3]])).toBeUndefined();
  expect(trendOf({ type: 'linear' }, [[1, 1]])).toBeUndefined();
});

test('names', () => {
  expect(trendlineName({ type: 'linear' }, 'Sales')).toBe('Linear (Sales)');
  expect(trendlineName({ type: 'movingAverage', period: 4 }, 'Sales')).toBe('4 per. Mov. Avg. (Sales)');
  expect(trendlineName({ type: 'linear', name: 'Mine' }, 'Sales')).toBe('Mine');
});
