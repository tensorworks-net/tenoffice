import { expect, test } from 'vitest';
import type { Axis } from './model.ts';
import { calendarDay, categoryScale, dateScale, daySerial, valueScale, type Range } from './scale.ts';

const axis = (props: Partial<Axis> = {}): Axis => ({ id: '1', type: 'value', ...props });
const atMost = (count: number) => (ticks: readonly number[]): boolean => ticks.length <= count + 1;
const limits = (data: Range, props?: Partial<Axis>, most = 10) => {
  const { min, max, major } = valueScale(axis(props), data, { fits: atMost(most) });
  return [min, max, major];
};

test('leaves a twentieth of the range above the data, and starts at zero', () => {
  expect(limits({ min: 1, max: 5 })).toEqual([0, 6, 1]);
  expect(limits({ min: 10, max: 50 })).toEqual([0, 60, 10]);
  expect(limits({ min: 1, max: 3 })).toEqual([0, 3.5, 0.5]);
});

test('starts half the range below the data when that is within a sixth of its maximum', () => {
  expect(limits({ min: 83, max: 100 })).toEqual([0, 120, 20]);
  expect(limits({ min: 90, max: 100 })).toEqual([84, 102, 2]);
  expect(limits({ min: 95, max: 100 })).toEqual([92, 101, 1]);
  expect(limits({ min: 47.5, max: 48.9 }, {}, 7)).toEqual([46.5, 49.5, 0.5]); // the room above counts what is below, too
});

// The least and the largest value, and the ends of the axis that Excel 2021 gives a box plot of them.
const NEWER = [
  [1, 9.4, 0, 10], [1, 9.5, 0, 10], [1, 9.6, 0, 12], [2, 19, 0, 20], [2, 19.1, 0, 20], [3, 38, 0, 40], [5, 47, 0, 50],
  [5, 47.6, 0, 50], [5, 48, 0, 60], [3, 95, 0, 100], [3, 95.3, 0, 100], [3, 96, 0, 120], [-2, 5, -3, 6], [-9, -3, -10, 0],
  [-9.5, -1, -10, 0], [-9.6, -1, -12, 0], [98, 100, 97, 100.5], [90, 100, 84, 102], [80, 100, 0, 120], [48, 50, 47, 50.5], [990, 1000, 984, 1002],
  [0.1, 0.95, 0, 1], [0.1, 0.96, 0, 1.2], [20, 12345, 0, 14000], [-100, -98, -100.5, -97], [-7, 7, -8, 8], [1, 1, 0, 1],
] as const;

test('the kinds since 2016 leave a twentieth of what lies between the values', () => {
  const ends = NEWER.map(([min, max]) => { const scale = valueScale(axis(), { min, max }, { fits: atMost(10), newer: true }); return [min, max, scale.min, scale.max]; });
  expect(ends).toEqual(NEWER);
});

test('mirrors the rules for negative data and goes both ways for mixed data', () => {
  expect(limits({ min: -5, max: -1 })).toEqual([-6, 0, 1]);
  expect(limits({ min: -100, max: -90 })).toEqual([-102, -84, 2]);
  expect(limits({ min: -3, max: 7 })).toEqual([-4, 8, 2]);
});

test('starts a single value at zero, and shows something for no data', () => {
  expect(limits({ min: 5, max: 5 })).toEqual([0, 6, 1]);
  expect(limits({ min: -5, max: -5 })).toEqual([-6, 0, 1]);
  expect(limits({ min: 0, max: 0 })[0]).toBe(0);
  expect(valueScale(axis(), undefined, { fits: atMost(10) }).max).toBeGreaterThan(0);
});

test('takes a larger unit where there is less room', () => {
  expect(limits({ min: 0, max: 50 }, {}, 4)).toEqual([0, 60, 20]);
  expect(limits({ min: 0, max: 50 }, {}, 20)).toEqual([0, 55, 5]);
});

test('does not go on forever where nothing fits', () => {
  expect(limits({ min: -1, max: 8 }, {}, 0)).toEqual([-10, 10, 10]);
  expect(limits({ min: 1, max: 5 }, {}, 0)).toEqual([0, 10, 10]);
});

test('ends with numbers that have no logarithm or no difference', () => {
  for (const data of [{ min: 5e-324, max: 1 }, { min: -1.7e308, max: 1.7e308 }, { min: 1, max: Infinity }]) for (const logBase of [0, 10, 1e12]) {
    const { ticks, min, max, at } = valueScale(axis({ logBase }), data, { fits: () => false });
    expect([...ticks, min, max, at(min), at(max)].every(Number.isFinite), `${data.min} ${logBase}`).toBe(true);
  }
});

test('keeps limits and units that are set', () => {
  expect(limits({ min: 0, max: 50 }, { min: 5, max: 45, majorUnit: 10 })).toEqual([5, 45, 10]);
  expect(valueScale(axis({ min: 5, max: 45, majorUnit: 10 }), undefined, { fits: atMost(10) }).ticks).toEqual([5, 15, 25, 35, 45]);
  expect(limits({ min: 0, max: 50 }, { max: -10 })[1]).toBe(-10);
});

test('survives units and limits that make no sense', () => {
  expect(valueScale(axis({ majorUnit: 1e-9 }), { min: 0, max: 1e6 }, { fits: atMost(10) }).ticks.length).toBeLessThan(1100);
  expect(limits({ min: 0, max: 1 }, { min: 10, max: 2 }).slice(0, 2)).toEqual([2, 10]);
  expect(limits({ min: 0, max: 1 }, { min: 3, max: 3 })[1]).toBeGreaterThan(3);
});

test('has ticks without rounding errors', () => {
  expect(valueScale(axis(), { min: 0, max: 0.65 }, { fits: atMost(10) }).ticks).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
});

test('shares end at 100%', () => {
  const scale = valueScale(axis(), { min: 0, max: 1 }, { fits: atMost(10), percent: true });
  expect([scale.max, scale.major]).toEqual([1, 0.1]);
});

test('turns around when reversed', () => {
  const scale = valueScale(axis({ reversed: true }), { min: 0, max: 4.5 }, { fits: atMost(10) });
  expect([scale.at(0), scale.at(5)]).toEqual([1, 0]);
});

test('goes by whole powers on a logarithmic axis', () => {
  const scale = valueScale(axis({ logBase: 10 }), { min: 3, max: 4200 }, { fits: atMost(10) });
  expect(scale.ticks).toEqual([1, 10, 100, 1000, 10000]);
  expect(scale.at(100)).toBeCloseTo(0.5);
  expect(scale.minorTicks).toContain(30);
});

test('gives categories bands, or puts the first and last at the ends', () => {
  const between = categoryScale(axis(), { count: 4, between: true }), on = categoryScale(axis(), { count: 5, between: false });
  expect([between.at(0), between.at(3), between.band]).toEqual([0.125, 0.875, 0.25]);
  expect([on.at(0), on.at(4)]).toEqual([0, 1]);
  expect(categoryScale(axis(), { count: 7, between: true, every: 3 }).ticks).toEqual([0, 3, 6]);
  expect([between.minorTicks, on.minorTicks]).toEqual([[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]]);
});

test("knows Excel's days", () => {
  expect(calendarDay(1)).toEqual({ year: 1900, month: 0, day: 1 });
  expect(calendarDay(61)).toEqual({ year: 1900, month: 2, day: 1 });
  expect(calendarDay(45000)).toEqual({ year: 2023, month: 2, day: 15 });
  for (const serial of [1, 59, 61, 45000]) {
    const { year, month, day } = calendarDay(serial);
    expect(daySerial(year, month, day)).toBe(serial);
  }
  expect(calendarDay(daySerial(2020, 1, 29, true), true)).toEqual({ year: 2020, month: 1, day: 29 });
});

test('counts dates in the largest unit that tells them apart', () => {
  const monthly = [0, 1, 2, 3, 4].map((month) => daySerial(2024, month, 1));
  const scale = dateScale(axis({ type: 'date' }), { dates: monthly, between: true, fits: atMost(10) });
  expect(scale.timeUnit).toBe('months');
  expect(scale.band).toBeCloseTo(0.2);
  expect(scale.at(monthly[1]!)).toBeCloseTo(0.3); // though January is longer than February
  expect(scale.ticks).toEqual(monthly);
});

test('leaves room for days without data', () => {
  const scale = dateScale(axis({ type: 'date' }), { dates: [45000, 45001, 45009], between: false, fits: atMost(20) });
  expect([scale.at(45000), scale.at(45001), scale.at(45009)].map((at) => Math.round(at * 9))).toEqual([0, 1, 9]);
});

test('spaces the labels of long stretches of days', () => {
  const dates = Array.from({ length: 700 }, (_, i) => 45000 + i);
  const scale = dateScale(axis({ type: 'date' }), { dates, between: false, fits: atMost(8) });
  expect(scale.ticks.length).toBeLessThanOrEqual(9);
  expect(scale.timeUnit).toBe('days');
});

test('knows no days after the year 9999', () => {
  const { min, max, ticks } = dateScale(axis({ type: 'date', max: 1e300 }), { dates: [45000, 1.7e12], between: false, fits: atMost(8) });
  expect([min, max]).toEqual([45000, 2_958_465]);
  expect(ticks.every(Number.isFinite)).toBe(true);
});
