import { expect, test } from 'vitest';
import { axisOf } from './axis.ts';

// 0–9 are 10 high, 10–19 hidden, 20–29 are 30, all others 10.
const some = () => axisOf(1_000_000, 10, [[10, 10, 0], [20, 10, 30]]);

test('goes from an index to its place', () => {
  const axis = some();
  expect([0, 5, 10, 15, 20, 21, 30].map((index) => axis.start(index))).toEqual([0, 50, 100, 100, 100, 130, 400]);
  expect(axis.total).toBe(100 + 300 + (1_000_000 - 30) * 10);
});

test('goes from a place to the line there', () => {
  const axis = some();
  expect([-5, 0, 9.9, 10, 99.9, 129, 130, 400, 1e12].map((place) => axis.at(place))).toEqual([0, 0, 0, 1, 9, 20, 21, 30, 999_999]);
});

test('gives no hidden line for a place, unless all are', () => {
  expect(axisOf(100, 0, [[0, 3, 10]]).at(1e6)).toBe(2);
  expect(axisOf(100, 10, [[0, 3, 0]]).at(0)).toBe(3);
  expect(axisOf(100, 0).at(5)).toBe(99);
});

test('is scaled with what was measured', () => {
  const axis = some();
  axis.resize(700, 25);
  const twice = axis.mapped((size) => 2 * size);
  expect([20, 699, 701, 1000].map((index) => twice.start(index))).toEqual([20, 699, 701, 1000].map((index) => 2 * axis.start(index)));
  expect([15, 700].map((index) => twice.size(index))).toEqual([0, 50]);
  expect(axis.size(700)).toBe(25);
});

test('passes hidden lines', () => {
  const axis = some();
  expect(axis.visible(10)).toBe(20);
  expect(axis.visible(19, -1)).toBe(9);
  expect(axisOf(10, 0).visible(0)).toBeUndefined();
  expect(axis.lines(8, 21)).toEqual([{ index: 8, start: 80, size: 10 }, { index: 9, start: 90, size: 10 }, { index: 20, start: 100, size: 30 }, { index: 21, start: 130, size: 30 }]);
});

test('lines that are measured later move those after them', () => {
  const axis = some();
  expect(axis.resize(3, 25)).toBe(true);
  expect(axis.resize(3, 25)).toBe(false);
  axis.resize(700_000, 5);
  expect([3, 4, 20, 30].map((index) => axis.start(index))).toEqual([30, 55, 115, 415]);
  expect(axis.size(3)).toBe(25);
  expect(axis.at(54)).toBe(3);
  expect(axis.start(700_001)).toBe(400 + (700_001 - 30) * 10 + 15 - 5);
  expect([...axis.resized()]).toEqual([[3, 25], [700_000, 5]]);
  expect([...axis.resized(3, 3)]).toEqual([[3, 25]]);
  expect([...axis.resized(4, 699_999)]).toEqual([]);
  expect([...axis.resized(699_998, 700_000)]).toEqual([[700_000, 5]]);
});

test('a copy goes its own way', () => {
  const axis = some();
  axis.resize(3, 25);
  const copy = axis.copy();
  copy.resize(4, 12);
  axis.resize(3, 10);
  expect([axis.start(10), copy.start(10)]).toEqual([100, 117]);
});

test('neither a copy nor the one it was made from changes the other, however often each is measured', () => {
  const axis = some();
  axis.resize(100, 12);
  const copy = axis.copy();
  axis.resize(101, 14);
  copy.resize(100, 16);
  copy.resize(101, 18);
  axis.resize(100, 20);
  expect([axis, copy].map((one) => [one.size(100), one.size(101), one.start(102) - one.start(100)])).toEqual([[20, 14, 34], [16, 18, 34]]);
});

test('is of sizes that can be added up, whatever a file says', () => {
  const axis = axisOf(1000, 10, [[1, 1, 1e300], [3, 1, -50], [5, 1, Number.NaN]]);
  expect(axis.start(3) - axis.start(2)).toBe(10);
  expect([3, 5].map((index) => axis.size(index))).toEqual([0, 0]);
  expect(axis.at(axis.start(4) + 5)).toBe(4);
});
