import { expect, test } from 'vitest';
import { Allowances, LIMITS } from './limits.ts';

const limits = { ...LIMITS, message: 1e6, atOnce: 10_000, perSecond: 1000 };

test('one can send a lot at once, and then has to wait until there is room for more', () => {
  const allowances = new Allowances(limits);
  expect(allowances.take('ann', 8000, 0)).toBe(0); // 9000 with what each message counts
  expect(allowances.take('ann', 4000, 0)).toBe(4000);
  expect(allowances.take('bob', 4000, 0)).toBe(0);
  expect(allowances.take('ann', 4000, 3999)).toBe(1);
  expect(allowances.take('ann', 4000, 4000)).toBe(0);
});

test('what is more than anybody may send at once is taken when nothing else was sent', () => {
  const allowances = new Allowances(limits);
  expect(allowances.take('ann', 1e6, 0)).toBe(0);
  expect(allowances.take('ann', 1e6, 0)).toBe(10_000);
});

test('who has waited long enough is forgotten, and may send as much as before', () => {
  const allowances = new Allowances(limits);
  allowances.take('ann', 5000, 0);
  allowances.forget(5000);
  expect(allowances.take('ann', 9000, 5000)).toBe(1000);
  allowances.forget(6000);
  expect(allowances.take('ann', 9000, 6000)).toBe(0);
});

test('what was done for somebody counts afterwards, even if it is more than they had left', () => {
  const allowances = new Allowances(limits);
  allowances.charge('ann', 15_000, 0);
  expect(allowances.take('ann', 1000, 0)).toBe(7000);
  expect(allowances.take('ann', 1000, 7000)).toBe(0);
});
