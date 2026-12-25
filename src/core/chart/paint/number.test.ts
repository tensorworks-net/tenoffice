import { expect, test } from 'vitest';
import { isDate, numberText, simpleText } from './number.ts';

test('the application formats numbers if it can', () => {
  const formatNumber = (value: number, format: string): string => `${value} as ${format}`;
  expect(numberText(5, '0.0', { formatNumber })).toBe('5 as 0.0');
  expect(numberText(5, 'G/通用格式', { formatNumber })).toBe('5 as General');
});

test.each([
  [1234.5, 'General', '1234.5'], [0.1 + 0.2, 'General', '0.3'], [1234.5, '#,##0.00', '1,234.50'], [0.125, '0%', '13%'], [0.125, '0.0%', '12.5%'], [-3, '0', '-3'],
  [45292, 'yyyy-mm-dd', '2024-01-01'],
])('%d as %s', (value, format, text) => expect(simpleText(value, format)).toBe(text));

test('which formats are of dates', () => {
  for (const format of ['m/d/yyyy', 'hh:mm', '[$-409]d-mmm']) expect(isDate(format), format).toBe(true);
  for (const format of ['General', '0.00', '#,##0 "days"', '[Red]0', '0\\d']) expect(isDate(format), format).toBe(false);
});

test('numbers that are no days', () => {
  expect([-1, 1e300, 2_958_465].map((value) => simpleText(value, 'yyyy-mm-dd'))).toEqual(['########', '########', '9999-12-31']);
});
