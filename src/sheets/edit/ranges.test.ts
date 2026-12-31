import { expect, test } from 'vitest';
import type { CellRange } from '../grid.ts';
import { intersection, parseRange, parseRanges, rangeName, rangesName } from '../refs.ts';
import { apart, cutOut, joined, late, meeting, soundMerges } from './ranges.ts';
import { random } from './testing.ts';

const does = (what: (...lists: readonly CellRange[][]) => CellRange[], ...lists: readonly string[]): string =>
  rangesName(what(...lists.map((list) => parseRanges(list))));

test('ranges apart, joined and cut', () => {
  expect(does(apart, 'B1:B9 A5:C5')).toBe('B1:B9 A5 C5');
  expect(does(joined, 'A1 A2:A3 B1:B3')).toBe('A1:B3');
  expect(does(cutOut, 'A1:A9 C1', 'A8 A2:B3')).toBe('A1 A4:A7 A9 C1');
  expect(meeting(parseRanges('A1:A9 C1 A8'), parseRanges('A8 A2:B3'))).toEqual([[1, 0], [], [0]]);
});

test('of merged cells that share some the first stay', () => {
  expect([['A5:B5', 'A5:E5'], ['A5:E5', 'A5:B5'], ['B2:D4', 'C3:E5', 'E5:F6'], ['H1:I2', 'H1:I2']].map(soundMerges)).toEqual([['A5:B5'], ['A5:E5'], ['B2:D4', 'E5:F6'], ['H1:I2']]);
});

test('of very many merged cells that share some the topmost stay, and no memory goes on it', () => {
  const all = Array.from({ length: 300_000 }, (_, i) => `A${i + 1}:XFD1048576`), apart = Array.from({ length: 300_000 }, (_, i) => `A${2 * i + 1}:B${2 * i + 2}`);
  const start = performance.now();
  expect(soundMerges(all)).toEqual(['A1:XFD1048576']);
  expect(soundMerges(apart)).toBe(apart);
  // Check every string without timing the test runner's recursive comparison of 300,000 entries.
  const kept = soundMerges([...apart, 'B3:C3', 'C1:D9']);
  expect(kept.length).toBe(apart.length + 1);
  expect(apart.every((range, i) => range === kept[i])).toBe(true);
  expect(kept.at(-1)).toBe('C1:D9');
  expect(performance.now() - start).toBeLessThan(5000);
});

test('large and unsorted lists of merges keep the first in file order, even when a later one starts higher', () => {
  const before = Array.from({ length: 3_000 }, (_, i) => `A${i + 1}:B${i + 1}`);
  expect(soundMerges([...before, 'E5:G8', 'D3:F6', 'C2:D4'])).toEqual([...before, 'E5:G8', 'C2:D4']);
  const wide = Array.from({ length: 10_000 }, (_, i) => `A${i + 1}:XFD${i + 1}`);
  expect(soundMerges(wide)).toBe(wide);
});

test('the index agrees with a first-in-file scan for shuffled ranges, including rejected and invalid entries', () => {
  const dice = random(16384);
  for (let pass = 0; pass < 6; pass++) {
    const list = Array.from({ length: 800 }, (_, i) => {
      const top = dice(300), left = dice(180);
      return i % 97 ? rangeName({ top, left, bottom: top + dice(18), right: left + dice(18) }) : '#REF!';
    });
    const kept: CellRange[] = [], skipped: number[] = [], reject = (r: CellRange) => r.left === 3;
    list.forEach((text, i) => {
      const range = parseRange(text);
      if (!range || reject(range) || kept.some((other) => intersection(other, range))) skipped.push(i);
      else kept.push(range);
    });
    expect(late(list, reject)).toEqual(skipped);
  }
});

test('thousands of ranges, one below the other or side by side, are not each compared with all', () => {
  const pieces = Array.from({ length: 8000 }, (_, i) => i * 2), start = performance.now();
  for (const list of [pieces.map((i) => ({ top: i, bottom: i, left: 0, right: 3 })), pieces.map((i) => ({ top: 4, bottom: 5, left: i, right: i }))]) {
    expect(joined([...list, ...list.slice(4000)])).toEqual(list);
  }
  expect(performance.now() - start).toBeLessThan(1000); // it took 10 s
});

test('every cell is where it has to be, and only once', () => {
  const dice = random(1);
  const some = (): CellRange[] => Array.from({ length: 1 + dice(6) }, () => {
    const top = dice(9), left = dice(5);
    return { top, left, bottom: top + dice(4), right: left + dice(3) };
  });
  const cells = (ranges: readonly CellRange[]): string[] => ranges.flatMap(({ top, left, bottom, right }) => {
    const width = right - left + 1;
    return Array.from({ length: (bottom - top + 1) * width }, (_, i) => `${top + Math.floor(i / width)}:${left + (i % width)}`);
  }).sort();
  const once = (ranges: readonly CellRange[]): string[] => [...new Set(cells(ranges))].sort();
  for (let i = 0; i < 500; i++) {
    const ranges = some(), holes = some(), gone = new Set(cells(holes));
    expect(cells(apart(ranges))).toEqual(once(ranges));
    expect(cells(joined(ranges))).toEqual(once(ranges));
    expect(once(cutOut(ranges, holes))).toEqual(once(ranges).filter((cell) => !gone.has(cell)));
  }
});
