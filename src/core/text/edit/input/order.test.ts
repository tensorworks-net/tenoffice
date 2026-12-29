import { expect, test } from 'vitest';
import { Order } from './order.ts';

test('what comes while something takes a while waits for it, and else nothing waits', async () => {
  const order = new Order(), said: string[] = [];
  let release = (): void => {};
  order.do(() => said.push('a'));
  expect([said.join(''), order.isWaiting]).toEqual(['a', false]);
  order.do(() => new Promise<void>((done) => { release = () => { said.push('b'); done(); }; }));
  order.do(() => said.push('c'));
  order.do(async () => { await Promise.resolve(); said.push('d'); });
  order.do(() => said.push('e'));
  expect([said.join(''), order.isWaiting]).toEqual(['a', true]);
  const settled = order.settled();
  release();
  await settled;
  expect(said.join('')).toBe('abcde');
  expect(order.isWaiting).toBe(false);
  order.do(() => said.push('f'));
  expect(said.at(-1)).toBe('f');
});
