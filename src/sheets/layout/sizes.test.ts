import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { columnPixels, columnWidth, digitIn, digitOf, digitOfUnit, DOT, fontOf, lineSize, paperOf, pointsToWidth, printedRoom, printedRow, usualColumnPixels, widthToPoints } from './sizes.ts';
import { inDots } from './print/in-dots.ts';
import { workbookOf } from './testing.ts';

const { theme } = workbookOf({});

// Calibri as it is, for the numbers everybody knows from Excel.
const calibri: Fonts = {
  ...fixedFonts(),
  width: (text, { size }) => text.length * size * 0.5068,
  metrics: (font) => ({ ...fixedFonts().metrics(font), ascent: 0.952 * font.size, descent: 0.269 * font.size, lineGap: 0 }),
};

test('a font of the theme is that of the theme, whatever it is called in the file', () => { // as asked of Excel 2021 with eight fonts
  const font = { font: { latin: 'ＭＳ Ｐゴシック' }, size: 11 };
  expect([fontOf(font, theme), fontOf({ ...font, scheme: 'minor' }, theme), fontOf({ ...font, scheme: 'major' }, theme)].map(({ family }) => family)).toEqual(['ＭＳ Ｐゴシック', 'Calibri', 'Calibri Light']);
});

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

test('fonts whose heights are fitted by hand have those that Excel gives them, and between two sizes what is between', () => {
  const height = (family: string, size: number, bold = false) => lineSize(calibri, { family, size, ...(bold && { bold }) }).height;
  expect([8, 10, 12, 18].map((size) => height('Verdana', size))).toEqual([10.5, 12.75, 15, 22.5]);
  expect([height('Times New Roman', 11), height('Times New Roman', 18, true), height('宋体', 11)]).toEqual([15, 22.5, 13.5]);
  expect(height('Trebuchet MS', 10.5)).toBeGreaterThanOrEqual(height('Trebuchet MS', 10));
  expect(height('Trebuchet MS', 10.5)).toBeLessThanOrEqual(height('Trebuchet MS', 11));
});

test('on paper a digit takes whole dots of a printer, and columns are wider in proportion', () => {
  const digit = digitOf(calibri, { family: 'Calibri', size: 11 });
  expect(widthToPoints(9.140625, digit)).toBeCloseTo((64 / 7) * 47 * (72 / 600));
  expect(pointsToWidth(widthToPoints(9.140625, digit), digit)).toBe(9.140625);
});

test('on paper Excel makes rows lower', () => {
  const styles = { Normal: { format: { font: { font: { latin: 'Calibri' }, size: 11 } } } };
  expect(15 * paperOf({ styles, theme }, calibri).rows).toBeCloseTo(121 * (72 / 600));
  expect(paperOf({ styles, theme, columnUnit: 5 }, calibri)).toEqual({ rows: 1, columns: 1 });
});

test('fractional heights on paper follow Excel 2021 through the last quarter pixel and the last dot', () => {
  const dots = (latin: string, size: number, scale = 1) => {
    const styles = { Normal: { format: { font: { font: { latin }, size } } } };
    const { rows } = paperOf({ styles, theme }, calibri);
    return (height: number) => Math.round((printedRow(height, rows, scale) * scale) / DOT);
  };
  const heights = [12.75, 15, 22.5, 25.5, 28.35, 30];
  expect(heights.map(dots('Calibri', 11))).toEqual([102, 121, 181, 205, 228, 242]);
  expect(heights.map(dots('Arial', 10))).toEqual([103, 121, 181, 206, 228, 242]);
  expect(heights.map(dots('Arial', 10, 0.75))).toEqual([77, 91, 136, 155, 171, 182]);
  expect([14.15, 14.2, 14.35, 14.55, 14.75, 14.95].map(dots('Calibri', 11))).toEqual([113, 115, 116, 118, 119, 121]);
  expect(printedRow(28.35, 1, undefined)).toBe(28.35);
});

test('Excel prints MS PGothic digits, kana and punctuation at their own advances in a mixed line', () => {
  const fonts = inDots(calibri, 1), text = '東3,あカ「（。';
  for (const family of ['MS PGothic', 'ＭＳ Ｐゴシック']) {
    const font = { family, size: 11 };
    const dots = Array.from(text, (c) => Math.round(fonts.width(c, font) / 0.12));
    expect(dots).toEqual([92, 46, 19, 87, 76, 46, 46, 61]);
    expect(fonts.width(text, font)).toBeCloseTo(473 * 0.12);
    expect(fonts.width('a\u0308', font)).toBe(calibri.width('a\u0308', font));
  }
});

test('names of fonts are what Windows takes for them', () => {
  const height = (family: string, size: number) => lineSize(calibri, { family, size }).height, dots = (family: string, size: number): number => {
    const { pixels, points } = digitOf(calibri, { family, size });
    return Math.round((pixels * points) / (72 / 600));
  };
  expect(['Geneva', 'arial', 'Helvetica', 'Palatino'].map((family) => height(family, 12))).toEqual([15, 15, 15, 15]);
  expect([height('Helv', 12), height('MS Sans Serif', 12), height('Times', 12)]).toEqual([15.75, 15.75, 15.75]);
  expect([dots('Helv', 10), dots('MS Sans Serif', 8), dots('Courier', 10), dots('돋움', 11)]).toEqual([44, 35, 48, 54]);
  expect([8, 9, 10, 11, 12].map((size) => dots('ＭＳ Ｐゴシック', size))).toEqual([34, 38, 42, 46, 50]);
  expect(widthToPoints(35.625, digitOf(calibri, { family: 'MS PGothic', size: 11 }))).toBeCloseTo(196.65);
  const strange: Fonts = { ...calibri, knows: ({ family }) => family !== 'Nobody Has This' };
  expect(lineSize(strange, { family: 'Nobody Has This', size: 12 }).height).toBe(15); // as Arial
  const standIn: Fonts = { ...calibri, knows: () => false };  // Carlito where there is no Calibri
  expect([11, 12].map((size) => digitOf(standIn, { family: 'Calibri', size }).pixels)).toEqual([7, 8]);
});

test('a row on paper is as high as Excel prints it in that default font', () => { // in dots
  const rowIn = (latin: string, size: number): number => {
    const styles = { Normal: { format: { font: { font: { latin }, size } } } };
    return Math.round((paperOf({ styles, theme }, calibri).rows * lineSize(calibri, { family: latin, size }).height) / (72 / 600));
  };
  expect([rowIn('Aptos Narrow', 11), rowIn('Aptos Narrow', 12), rowIn('Comic Sans MS', 10), rowIn('Courier New', 12)]).toEqual([127, 137, 133, 115]);
  expect(rowIn('Comic Sans MS', 20)).toBe(Math.round((159 - 8) * 1.67) + 8);
});

test('the room beside text on paper is a quarter of a digit in whole dots, and what does not grow with the sheet', () => {
  const dots = (scale: number, size = 11) => Object.values(printedRoom(inDots(calibri, scale), { family: 'Calibri', size }, scale)).map((length) => Math.round((length * scale * 600) / 7.2) / 10);
  expect([1, 0.5, 1.5].map((scale) => dots(scale))).toEqual([[15.5, 16.5, 3.7, 3], [9.5, 10.5, 3.7, 3], [21.5, 22.5, 3.7, 3]]);
  expect([dots(1, 8)[0], dots(1, 20)[0], dots(0.6, 8)[0], dots(0.6, 20)[0]]).toEqual([12.5, 25.5, 8.5, 16.5]); // of cells in other sizes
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
