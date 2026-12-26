import { afterEach, expect, test, vi } from 'vitest';
import type { Change } from '../core/edit/change.ts';
import { inPortions } from './portions.ts';

afterEach(() => void vi.restoreAllMocks());
const changes: readonly Change[] = Array.from({ length: 1000 }, (_, seq) => ({ client: 1, seq, after: {}, ops: [] }));

// Changes of which each takes so many milliseconds, and what others got done meanwhile.
async function taking(each: number, take: (portion: readonly Change[]) => boolean | void = () => {}) {
  let time = 0, turns = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const portions: number[][] = [], busy: number[] = [];
  let since = 0, isDone = false;
  const others = (): void => {
    if (isDone) return;
    turns++;
    busy.push(time - since);
    since = time;
    setTimeout(others);
  };
  setTimeout(others);
  const spent = await inPortions(changes, (portion) => {
    portions.push(portion.map(({ seq }) => seq));
    time += each * portion.length;
    return take(portion);
  });
  isDone = true;
  return { portions, turns, spent, longest: Math.max(...busy, time - since) };
}

test('all of it is taken in, one after the other, and the others have their turn every few milliseconds', async () => {
  const { portions, turns, spent, longest } = await taking(1);
  expect(portions.flat()).toEqual(changes.map(({ seq }) => seq));
  expect(spent).toBe(1000);
  expect(turns).toBeGreaterThan(20);
  expect(longest).toBeLessThanOrEqual(45);
});

test('what is quick is taken in together, and what takes long by itself', async () => {
  expect((await taking(0.01)).portions.length).toBeLessThan(20);
  expect((await taking(50)).portions.every(({ length }) => length === 1)).toBe(true);
});

test('who has enough gets no more', async () => {
  let count = 0;
  const { portions } = await taking(1, ({ length }) => (count += length) < 100);
  expect(portions.flat().length).toBe(count);
  expect(count).toBeLessThan(200);
});
