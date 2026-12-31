import { expect, test } from 'vitest';
import { ticks } from './ruler.ts';

test('ruler labels pan with the origin and adapt to drawing scale and zoom', () => {
  const labels = (scale: number) => ticks(220, 60, scale).filter((tick) => tick.label !== undefined).map(({ at, label }) => [at, label]);
  expect(labels(60)).toEqual([[0.5, '-1'], [60.5, '0'], [120.5, '1'], [180.5, '2']]);
  expect(labels(18)).toEqual([[60.5, '0'], [150.5, '5']]);
  expect(labels(300)).toEqual([[0.5, '-0.2'], [60.5, '0'], [120.5, '0.2'], [180.5, '0.4']]);
  expect(ticks(100, 1e50, 50).length).toBeLessThan(20);
  expect(ticks(100, 0, 0)).toEqual([]);
});
