import { expect, test } from 'vitest';
import { compare, numberText, round15, toLogical, toNumber, toText } from './coerce.ts';
import { fromSerial, timeOf, toSerial, weekday } from './dates.ts';
import { relativeKey } from './key.ts';
import { Matrix, type Value, zip } from './values.ts';

test('values are taken for others as in Excel', () => {
  expect([toNumber(null), toNumber(true), toNumber('12%'), toNumber(' 7 '), toNumber('')]).toEqual([0, 1, 0.12, 7, { error: '#VALUE!' }]);
  expect([toText(null), toText(true), toText(1e21), toText(0.1 + 0.2), toText(-0)]).toEqual(['', 'TRUE', '1E+21', '0.3', '0']);
  expect([toLogical(null), toLogical(2), toLogical('true'), toLogical('x')]).toEqual([false, true, true, { error: '#VALUE!' }]);
});

test('numbers have 15 digits as text and in comparisons', () => {
  expect([numberText(123456789012345680), numberText(0.000012345), numberText(1 / 3), numberText(1e-16), numberText(100000)]).toEqual(['123456789012346000', '0.000012345', '0.333333333333333', '0.0000000000000001', '100000']);
  expect(round15(0.1 + 0.2)).toBe(0.3);
  expect(compare(0.1 + 0.2, 0.3)).toBe(0);
  expect(compare(1, 1 + 1e-13) < 0).toBe(true);
});

test('numbers come before text, and that before logical values', () => {
  expect(compare(1e9, 'a') < 0).toBe(true);
  expect(compare('z', false) < 0).toBe(true);
  expect(compare('ABC', 'abc')).toBe(0);
  expect(compare(null, 0)).toBe(0);
  expect(compare(null, '')).toBe(0);
});

test('hyphens and apostrophes decide between otherwise equal words', () => {
  expect(compare('-5', '1')).toBeGreaterThan(0);
  expect(compare("a'c", 'ab')).toBeGreaterThan(0);
  expect(compare('a_b', 'ab')).toBeLessThan(0);
  expect(['-ab', 'a-b', 'ab', "a'b", 'ab-'].sort(compare)).toEqual(['ab', 'ab-', "a'b", 'a-b', '-ab']);
});

test('days count from 1900, with the day that never was, or from 1904', () => {
  const date = (serial: number, date1904 = false) => { const { year, month, day } = fromSerial(serial, date1904); return `${year}-${month}-${day}`; };
  expect([date(1), date(59), date(60), date(61), date(45365), date(0, true), date(43903, true)]).toEqual(['1900-1-1', '1900-2-28', '1900-2-29', '1900-3-1', '2024-3-14', '1904-1-1', '2024-3-14']);
  for (const serial of [1, 59, 60, 61, 1000, 45365, 2958465]) { const { year, month, day } = fromSerial(serial); expect(toSerial(year, month, day)).toBe(serial); }
  expect([weekday(1), weekday(45365)]).toEqual([0, 4]); // Sunday, for Excel, and a Thursday
  expect(timeOf(0.999994)).toEqual({ hour: 23, minute: 59, second: 59 });
});

test('a formula filled down has one key', () => {
  expect(relativeKey('SUM(A1:$B$2)*C3', 4, 5)).toBe(relativeKey('SUM(A2:$B$2)*C4', 5, 5));
  expect(relativeKey('SUM(A1:$B$2)*C3', 4, 5)).not.toBe(relativeKey('SUM(A1:$B$2)*C3', 5, 5));
  expect(relativeKey('XFD:XFD', 0, 9)).not.toBe(relativeKey('XFE:XFE', 0, 10)); // that is a name
  expect(relativeKey('"A1"&B:B', 0, 0)).toBe(relativeKey('"A1"&B:B', 9, 0));
  expect(relativeKey('A1(2)+Sheet1!B2+LOG10(3)', 0, 0)).toBe(relativeKey('A1(2)+Sheet1!B3+LOG10(3)', 1, 0));
});

test('a matrix keeps only what is filled, and is as large as it is', () => {
  const whole = new Matrix(1_048_576, 1, [1, 2], 2, 1);
  expect([whole.rows, whole.at(1, 0), whole.at(5, 0)]).toEqual([1_048_576, 2, null]);
  const doubled = zip([whole, new Matrix(1, 1, [10])], ([a, b]) => Number(a) + Number(b));
  expect([doubled.rows, doubled.at(0, 0), doubled.at(99, 0)]).toEqual([1_048_576, 11, 10]);
  expect(zip([Matrix.row([1, 2]), Matrix.row([1, 2, 3])], ([a]) => a!).at(0, 2)).toEqual({ error: '#N/A' });
});

test('beyond what is stored, single rows and matrices that end earlier still have their say', () => {
  const texts = (matrix: Matrix) => matrix.toRows().map((row) => row.map((value) => (typeof value === 'object' && value ? value.error : value ?? '')).join(' '));
  const column = new Matrix(4, 1, ['a'], 1, 1), join = ([a, b]: Value[]) => (a === null ? `-${String(b)}` : typeof a === 'object' ? a : `${String(a)}${typeof b === 'object' && b ? '?' : String(b)}`);
  expect(texts(zip([column, Matrix.row(['x', 'y'])], join))).toEqual(['ax ay', '-x -y', '-x -y', '-x -y']);
  expect(texts(zip([column, Matrix.column(['x', 'y'])], join))).toEqual(['ax', '-y', '-[object Object]', '-[object Object]']);
  expect(() => zip([new Matrix(1_048_576, 1, []), new Matrix(2, 16_384, [])], join)).toThrow(RangeError);
});
