import { expect, test } from 'vitest';
import type { BorderLine } from '../text/properties.ts';
import { readBorders, writeBorders } from './borders.ts';

const written = (line: BorderLine): Record<string, string | undefined> => {
  const out: Record<string, string | undefined> = {};
  writeBorders({ top: line, right: line, bottom: line, left: line }, out, () => '000000');
  return out;
};

test('the lines of a border add up to its width', () => {
  expect(written({ style: 'thickThinSmallGap', width: 6 })).toMatchObject({ 'fo:border': '7.5pt double #000000', 'style:border-line-width': '6pt 0.75pt 0.75pt' });
  expect(written({ style: 'thinThickMediumGap', width: 3 })).toMatchObject({ 'fo:border': '6pt double #000000', 'style:border-line-width': '1.5pt 1.5pt 3pt' });
  expect(written({ style: 'thickThinLargeGap', width: 4.5 })).toMatchObject({ 'fo:border': '6.75pt double #000000', 'style:border-line-width': '1.5pt 4.5pt 0.75pt' });
  expect(written({ style: 'outset', width: 1 })['fo:border']).toBe('2.75pt outset #000000');
});

test('two lines are read as they were written', () => {
  for (const style of ['double', 'thickThinSmallGap', 'thinThickSmallGap', 'thickThinMediumGap', 'thinThickMediumGap', 'thickThinLargeGap', 'thinThickLargeGap', 'threeDEmboss', 'inset']) {
    expect(readBorders(written({ style, width: 3 }) as Record<string, string>).left).toMatchObject({ style, width: 3 });
  }
});
