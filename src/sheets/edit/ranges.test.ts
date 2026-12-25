import { expect, test } from 'vitest';
import type { CellRange } from '../grid.ts';
import { parseRanges, rangesName } from '../refs.ts';
import { apart, cutOut, joined, meeting } from './ranges.ts';
import { random } from './testing.ts';

const does = (what: (...lists: readonly CellRange[][]) => CellRange[], ...lists: readonly string[]): string =>
  rangesName(what(...lists.map((list) => parseRanges(list))));

test('ranges apart, joined and cut', () => {
  expect(does(apart, 'B1:B9 A5:C5')).toBe('B1:B9 A5 C5');
  expect(does(joined, 'A1 A2:A3 B1:B3')).toBe('A1:B3');
  expect(does(cutOut, 'A1:A9 C1', 'A8 A2:B3')).toBe('A1 A4:A7 A9 C1');
  expect(meeting(parseRanges('A1:A9 C1 A8'), parseRanges('A8 A2:B3'))).toEqual([[1, 0], [], [0]]);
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
