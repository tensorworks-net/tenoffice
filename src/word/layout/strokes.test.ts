import { expect, test } from 'vitest';
import { thicknessOf } from './strokes.ts';

test('how thick a border of several lines is, by the width of one of them', () => {
  const thick = (style: string): number => thicknessOf({ style, width: 3 });
  expect(['thinThickSmallGap', 'thinThickMediumGap', 'thinThickLargeGap'].map(thick)).toEqual([4.5, 6, 5.25]);
  expect(['threeDEmboss', 'threeDEngrave', 'inset', 'outset'].map(thick)).toEqual([6, 6, 3, 3]);
});

test('some lines are as thick as Word has them, whatever width they ask for', () => { // word-stops-table-borders TB4
  const thick = (style: string) => [0.5, 1.5, 3, 6].map((width) => thicknessOf({ style, width }));
  expect(thick('wave')).toEqual([3, 3.75, 3, 3]);
  expect(thick('doubleWave')).toEqual([5.25, 5.25, 5.25, 5.25]);
  expect(thick('dashDotStroked')).toEqual([3, 3, 3, 3]);
  expect(thick('threeDEmboss')).toEqual([2, 3, 6, 9]);
});
