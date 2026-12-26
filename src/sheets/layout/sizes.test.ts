import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { columnPixels, columnWidth, digitIn, digitOf, digitOfUnit, lineSize, paperOf, pointsToWidth, usualColumnPixels, widthToPoints } from './sizes.ts';
import { workbookOf } from './testing.ts';

// Calibri as it is, for the numbers everybody knows from Excel.
const calibri: Fonts = {
  ...fixedFonts(),
  width: (text, { size }) => text.length * size * 0.5068,
  metrics: (font) => ({ ...fixedFonts().metrics(font), ascent: 0.952 * font.size, descent: 0.269 * font.size, lineGap: 0 }),
};

test('a column of the usual width is 64 pixels', () => {
  const { pixels: digit } = digitOf(calibri, { family: 'Calibri', size: 11 });
  expect(digit).toBe(7);
  expect(usualColumnPixels(digit)).toBe(64);
  expect(columnPixels(9.140625, digit)).toBe(64);
});

test('widths in files are pixels', () => {
  for (const digit of [5, 7, 8, 9]) for (let pixels = 0; pixels < 400; pixels++) expect(columnPixels(columnWidth(pixels, digit), digit)).toBe(pixels);
});

test('of a default font that is not here the widths in the file tell how wide a digit is', () => {
  const digitFor = (pixels: number, digit: number, size: number): number => {
    const styles = { Normal: { format: { font: { font: { latin: 'Cordia New' }, size } } } };
    const columns = Object.fromEntries([8, 40, 101, 134].slice(0, pixels).map((width, i) => ['ABCD'[i]!, { width: columnWidth(width, digit) }]));
    return digitIn({ ...workbookOf({ columns }), styles }, calibri).pixels;
  };
  expect(digitFor(4, 7, 16)).toBe(7);                      // 11 as measured here
  expect(digitFor(2, 7, 16)).toBe(11);                     // that may be chance
  expect([digitFor(4, 6, 10), digitFor(4, 9, 10)]).toEqual([7, 7]); // from another screen
});

test('rows are as high as Excel makes them for Calibri', () => {
  const heights = [10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28].map((size) => lineSize(calibri, { family: 'Calibri', size }).height);
  expect(heights).toEqual([12.75, 15, 15.75, 18.75, 21, 23.25, 26.25, 28.5, 31.5, 33.75, 36]);
});

test('on paper a digit takes whole dots of a printer, and columns are wider in proportion', () => {
  const digit = digitOf(calibri, { family: 'Calibri', size: 11 });
  expect(widthToPoints(9.140625, digit)).toBeCloseTo((64 / 7) * 47 * (72 / 600));
  expect(pointsToWidth(widthToPoints(9.140625, digit), digit)).toBe(9.140625);
});

test('on paper Excel makes rows lower', () => {
  const styles = { Normal: { format: { font: { font: { latin: 'Calibri' }, size: 11 } } } };
  expect(15 * paperOf({ styles }, calibri).rows).toBeCloseTo(121 * (72 / 600));
  expect(paperOf({ styles, columnUnit: 5 }, calibri)).toEqual({ rows: 1, columns: 1 });
});

test('the same baseline whether a font has its room as a gap or in its ascent', () => {
  const across: Fonts = { ...calibri, metrics: (font) => ({ ...calibri.metrics(font), ascent: 0.75 * font.size, descent: 0.25 * font.size, lineGap: 0.221 * font.size }) };
  const font = { family: 'Calibri', size: 11 };
  expect(lineSize(across, font)).toEqual(lineSize(calibri, font));
});

test('widths that were lengths in the file are not rounded to pixels', () => {
  const digit = digitOfUnit(5.25);
  expect(widthToPoints(100 / 5.25, digit)).toBeCloseTo(100);
  expect(pointsToWidth(100, digit)).toBeCloseTo(100 / 5.25);
});
