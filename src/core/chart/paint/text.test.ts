// The short way of laying out a plain line comes to the same as the long one.
import { expect, test } from 'vitest';
import type { CharacterProps } from '../../text/properties.ts';
import { environment } from '../testing.ts';
import { environmentOf } from './environment.ts';
import { layoutLabel, type LabelOptions } from './text.ts';

const all = environmentOf({ plots: [], series: [], axes: [] }, environment);
const LONG: LabelOptions = { paragraph: {} }; // that has something to say goes the long way

const FONTS: readonly CharacterProps[] = [{ size: 10 }, { size: 7.5, bold: true }, { size: 12, underline: 'single' }, { size: 9, spacing: 2 }, { size: 9, caps: 'all' }, { size: 9, caps: 'small' }];

test.each(FONTS)('letters set as %o', (font) => {
  for (const text of ['1,234.5', 'North and South', 'a']) {
    const short = layoutLabel(text, font, all), long = layoutLabel(text, font, all, LONG);
    expect(short.paint(3, 4)).toEqual(long.paint(3, 4));
    expect([short.width, short.height]).toEqual([long.width, long.height]);
  }
});

test('a line that is too long is broken', () => {
  expect(layoutLabel('North and South', { size: 10 }, all, { width: 40 }).height).toBeGreaterThan(layoutLabel('North', { size: 10 }, all).height * 1.5);
});
