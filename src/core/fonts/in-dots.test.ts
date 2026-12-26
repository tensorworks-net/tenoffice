import { expect, test } from 'vitest';
import { fixedFonts } from './fixed-fonts.ts';
import type { Fonts } from './fonts.ts';
import { inDots } from './in-dots.ts';

// The measures of Liberation Serif. What LibreOffice 26.8 makes of them: 12 points give 266 twips and 10 of gap.
const serif: Fonts = { ...fixedFonts(), metrics: (font) => ({ ...fixedFonts().metrics(font), ascent: (1825 / 2048) * font.size, descent: (443 / 2048) * font.size, lineGap: (87 / 2048) * font.size }) };
const twips = (size: number): number[] => {
  const { ascent, descent, lineGap } = inDots(serif).metrics({ family: 'Liberation Serif', size });
  return [Math.round((ascent + descent) * 20), Math.round(lineGap * 20)];
};

test('heights are whole dots of a printer', () => {
  expect([8, 10, 10.5, 11, 12, 13, 24].map(twips)).toEqual([[178, 7], [221, 10], [233, 10], [245, 10], [266, 10], [286, 12], [530, 19]]);
});

test('the same fonts give the same object, and widths stay', () => {
  expect(inDots(serif)).toBe(inDots(serif));
  expect(inDots(serif).width('abc', { family: 'x', size: 11 })).toBe(serif.width('abc', { family: 'x', size: 11 }));
});
