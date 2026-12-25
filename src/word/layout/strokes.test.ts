import { expect, test } from 'vitest';
import { thicknessOf } from './strokes.ts';

test('how thick a border of several lines is, by the width of one of them', () => {
  const thick = (style: string): number => thicknessOf({ style, width: 3 });
  expect(['thinThickSmallGap', 'thinThickMediumGap', 'thinThickLargeGap'].map(thick)).toEqual([4.5, 6, 5.25]);
  expect(['threeDEmboss', 'threeDEngrave', 'inset', 'outset'].map(thick)).toEqual([6, 6, 6.75, 6.75]);
});
