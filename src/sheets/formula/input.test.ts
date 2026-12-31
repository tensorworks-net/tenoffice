import { expect, test } from 'vitest';
import { readNumber } from './input.ts';

const read = (text: string) => {
  const found = readNumber(text);
  return found && [found.value, found.format];
};

test('reads numbers as they are written', () => {
  const cases: Record<string, unknown> = {
    '1,234.50': [1234.5, '#,##0.00'], ' -5 ': [-5, undefined], '12%': [0.12, '0%'], '1.5%': [0.015, '0.00%'], '(3)': [-3, undefined], '1e3': [1000, '0.00E+00'], '$5': [5, '$#,##0_);[Red]($#,##0)'], '-$5.10': [-5.1, '$#,##0.00_);[Red]($#,##0.00)'],
    '1 1/2': [1.5, '# ?/?'], '-2 3/10': [-2.3, '# ??/??'], '.5': [0.5, undefined], '5.': [5, undefined],
  };
  for (const [text, expected] of Object.entries(cases)) expect([text, read(text)]).toEqual([text, expected]);
});

test('reads dates and times', () => {
  const cases: Record<string, unknown> = {
    '3/14/2024': [45365, 'm/d/yyyy'], '2024-03-14': [45365, 'm/d/yyyy'], '14-Mar-2024': [45365, 'd-mmm-yy'], 'March 14, 2024': [45365, 'd-mmm-yy'], 'Mar 2024': [45352, 'mmm-yy'], '3/14/29': [47191, 'm/d/yyyy'], '3/14/30': [11031, 'm/d/yyyy'],
    '1:30': [0.0625, 'h:mm'], '1:30 PM': [0.5625, 'h:mm AM/PM'], '30:00': [1.25, '[h]:mm:ss'], '3/14/2024 6:00': [45365.25, 'm/d/yyyy h:mm'], '2/29/1900': [60, 'm/d/yyyy'],
    '1/2/3': [37623, 'm/d/yyyy'], '1-2-3': [37623, 'm/d/yyyy'], '1/2/0': [36527, 'm/d/yyyy'], '1/2/9': [39815, 'm/d/yyyy'], '1-Mar-5': [38412, 'd-mmm-yy'],
  };
  for (const [text, expected] of Object.entries(cases)) expect([text, read(text)]).toEqual([text, expected]);
});

test('two digits behind a month are a year where the month has no such day', () => {
  const cases: Record<string, unknown> = { 'Jan-00': [36526, 'mmm-yy'], 'Feb-30': [10990, 'mmm-yy'], 'Mar 45': [16497, 'mmm-yy'], 'Jan-0': undefined };
  for (const [text, expected] of Object.entries(cases)) expect([text, read(text)]).toEqual([text, expected]);
});

test('accepts a single elapsed time field like Excel', () => {
  expect(read('1:75')).toEqual([0.09375, 'h:mm']);
  expect(read('0:240')).toEqual([4 / 24, 'h:mm']);
  expect(read('0:60:30.5')).toEqual([3630.5 / 86400, 'h:mm:ss']);
  expect(read('1:2:90')).toEqual([3810 / 86400, 'h:mm:ss']);
  expect(read('0:9999')).toEqual([9999 / 1440, '[h]:mm:ss']);
  for (const text of ['25:65', '0:65:60', '12:60 PM', '0:00:65 AM', '0:10000', '0:059', '012:00']) expect(readNumber(text), text).toBeUndefined();
});

test('leaves text alone', () => {
  for (const text of ['', ' ', 'abc', '1 2', '1,23', '2/30/2024', '13/13/2024', '1-2-3-4', '1/2/103', '1.2.3', '(5', '1/0', '5 apples', '--5', '$', '%', 'Marching 5']) expect([text, readNumber(text)]).toEqual([text, undefined]);
});

test('percent shifts the decimal point even when the value has its own exponent', () => {
  expect(read('1E-8%')).toEqual([1e-10, '0%']);
  expect(read('0.00000001%')).toEqual([1e-10, '0.00%']);
  expect(read('(-2E-8%)')).toBeUndefined();
  expect(read('(2E-8%)')).toEqual([-2e-10, '0%']);
  expect(read('-1.23E+30%')).toEqual([-1.23e28, '0.00%']);
  expect(read('1e308%')).toEqual([1e306, '0%']);
  expect(read('1e9999%')).toBeUndefined();
  expect(read('9'.repeat(500) + ' 1/2')).toBeUndefined();
});
