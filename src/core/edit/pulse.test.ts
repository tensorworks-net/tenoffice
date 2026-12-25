import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Pulse } from './pulse.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('the first time it is done at once, and then no more often than said', async () => {
  let done = 0;
  const pulse = new Pulse(100, () => { done++; });
  pulse.ask();
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toBe(1);
  for (let i = 0; i < 25; i++) {
    pulse.ask();
    await vi.advanceTimersByTimeAsync(10);
  }
  expect(done).toBe(3);
  await vi.advanceTimersByTimeAsync(1000);
  expect(done).toBe(4);
});

test('one at a time: what is asked for meanwhile is done afterwards', async () => {
  const going: (() => void)[] = [];
  const pulse = new Pulse(0, () => new Promise<void>((resolve) => void going.push(resolve)));
  pulse.ask();
  await vi.advanceTimersByTimeAsync(10);
  pulse.ask();
  await vi.advanceTimersByTimeAsync(10);
  expect(going).toHaveLength(1);
  going[0]!();
  await vi.advanceTimersByTimeAsync(10);
  expect(going).toHaveLength(2);
  let settled = false;
  void pulse.settle().then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(10);
  expect(settled).toBe(false);
  going[1]!();
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
});

test('after stopping nothing is done any more', async () => {
  let done = 0;
  const pulse = new Pulse(10, () => { done++; });
  pulse.ask();
  pulse.stop();
  pulse.ask();
  await vi.advanceTimersByTimeAsync(100);
  await pulse.settle();
  expect(done).toBe(0);
});
