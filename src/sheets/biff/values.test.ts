import { expect, test } from 'vitest';
import { errorCode, errorName, fromRk, toRk } from './values.ts';

test('numbers that fit into four bytes come back as they were', () => {
  for (const value of [0, 1, -1, 12.34, 80.5, 536_870_911, -536_870_912, 0.01, 1e100]) {
    const rk = toRk(value);
    if (rk !== undefined) expect(fromRk(rk)).toBe(value);
  }
});

test('what was packed before does not get into the next number', () => {
  toRk(1 / 3);
  expect(fromRk(toRk(80.5)!)).toBe(80.5);
});

test('others do not', () => {
  for (const value of [1 / 3, Math.PI, 0.123456789]) expect(toRk(value)).toBeUndefined();
});

test('an error that Excel 2003 did not have is #VALUE!', () => {
  expect(errorName(errorCode('#N/A'))).toBe('#N/A');
  expect(errorName(errorCode('#SPILL!'))).toBe('#VALUE!');
});
