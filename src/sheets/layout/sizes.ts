// Excel's units: columns are measured in digits of the default font, and everything is whole pixels, 96 to the inch. The
// rules here explain the widths and automatic heights in thousands of files that Excel wrote.
//
// On the screen Excel draws letters fitted to pixels: a digit of Calibri 11 takes 7 of them instead of 7.4. On paper it
// takes 47 dots of a printer with 600 to the inch, and columns are wider in proportion, so that what fits on one fits on
// the other. The scales that Excel has saved for sheets fitted to a page's width say so: they hold for columns of this
// width in every other file, and hardly ever for those of the screen. We draw letters as they are everywhere, and so
// columns are always as wide as on paper.
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Font } from '../../core/paint/scene.ts';
import { pixels, fromPixels } from '../../core/units.ts';
import type { CellFont, Workbook } from '../model.ts';
import { NORMAL } from '../format.ts';
import { memoize } from './memo.ts';

export const PIXEL = pixels(1);

export const DEFAULT_FONT: Font = { family: 'Calibri', size: 11 };

// The font a format asks for. A theme's font is stored with its name, which is what Excel goes by.
export function fontOf({ font, size, bold, italic }: CellFont = {}): Font {
  return {
    family: font?.latin ?? font?.eastAsian ?? DEFAULT_FONT.family, size: size && size > 0 ? size : DEFAULT_FONT.size,
    ...(bold && { bold }), ...(italic && { italic }),
  };
}

export const normalFont = (workbook: Pick<Workbook, 'styles'>): Font => fontOf(workbook.styles[NORMAL]?.format.font);

// ---- columns ----

// Digits that have another width on Excel's screen than their outlines say: fitted to pixels by hand, or from bitmaps. The
// widths that Excel has saved in files with these default fonts are whole pixels only with digits of so many.
const DIGITS: Readonly<Record<string, number>> = {
  'Calibri 11': 7, 'Times New Roman 10': 6, 'Georgia 10': 9, 'Arial Narrow 7': 5, 'MS Sans Serif 11': 7,
  '宋体 11': 8, 'SimSun 11': 8, '宋体 12': 8, 'SimSun 12': 8, '新細明體 12': 8, 'PMingLiU 12': 8, 'ＭＳ Ｐゴシック 11': 8, 'MS PGothic 11': 8,
};

export interface Digit {
  readonly pixels: number;                 // of the widest digit, as Excel counts: whole ones
  readonly points: number;                 // what one of these pixels comes to on paper
  readonly exact?: boolean;                // widths are lengths, and not whole pixels
}

const DOT = 72 / 600;
const dotsOf = (length: number): number => Math.round(length / DOT);

export function digitOf(fonts: Fonts, font: Font): Digit {
  const width = Math.max(...Array.from('0123456789', (digit) => fonts.width(digit, font))) / font.size;
  const whole = DIGITS[`${font.family} ${font.size}`] ?? Math.max(1, Math.round(width * Math.round(fromPixels(font.size))));
  return { pixels: whole, points: (Math.round(width * dotsOf(font.size)) * DOT) / whole || PIXEL };
}

// The default font may not be here, and the digits of what stands in for it be much wider: those of Thai fonts are small. But widths
// in files are whole pixels, and with enough of them there is only one digit that all go with. One that differs less is that
// of another screen: a file from a Mac has Arial 10 with 6, and one from a screen with more dots with 9.
const NARROW = 0.82;
export const digitIn = ({ styles, sheets }: Pick<Workbook, 'styles' | 'sheets'>, fonts: Fonts): Digit => digitWith(measuredDigit(styles, fonts), savedWidths(sheets));

const measuredDigit = memoize((styles: Workbook['styles'], fonts: Fonts): Digit => digitOf(fonts, normalFont({ styles })));
const savedWidths = memoize((sheets: Workbook['sheets']): readonly number[] =>
  [...new Set(sheets.flatMap(({ grid }) => grid.columnInfos.map(({ info: { width = 0 } }) => width % 1)))].filter(Boolean));
const digitWith = memoize((measured: Digit, widths: readonly number[]): Digit => {
  if (widths.length < 3) return measured;
  for (let digit = 5; digit < NARROW * measured.pixels; digit++) {
    if (widths.every((width) => Math.trunc((Math.round(width * digit) / digit) * 256) === width * 256)) return { pixels: digit, points: PIXEL };
  }
  return measured;
});

// ECMA-376 part 1, 18.3.1.13: from what files say to pixels and back.
export const columnPixels = (width: number, digit: number): number => Math.trunc(((256 * width + Math.trunc(128 / digit)) / 256) * digit);
export const columnWidth = (pixels: number, digit: number): number => Math.trunc((pixels / digit) * 256) / 256;

export const widthToPoints = (width: number, { pixels, points, exact }: Digit): number => (exact ? width * pixels : columnPixels(width, pixels)) * points;
export const pointsToWidth = (length: number, { pixels, points, exact }: Digit): number =>
  (exact ? length / points / pixels : columnWidth(Math.round(length / points), pixels));

const units = new Map<number, Digit>();

// For files that state lengths: see `Workbook.columnUnit`.
export function digitOfUnit(unit: number): Digit {
  let digit = units.get(unit);
  if (!digit) units.set(unit, (digit = { pixels: 7, points: unit / 7, exact: true }));
  return digit;
}

// Room beside the text, on each side; the line of the grid takes another pixel on the right.
export const paddingPixels = (digit: number): number => Math.ceil(digit / 4);

// Of columns about which nothing is said: so many digits, up to the next multiple of 8 pixels.
export const usualColumnPixels = (digit: number, digits = 8): number => Math.ceil((digits * digit + 2 * paddingPixels(digit) + 1) / 8) * 8;

// ---- rows ----

export interface LineSize {
  readonly ascent: number;                 // points above the baseline
  readonly height: number;
}

// Lines whose height in Excel is not what the font's measures come to: the common old fonts have a table of heights fitted
// to pixels by hand (VDMX). By the font's size in pixels: how many a row with one line has, for regular and for bold text.
// From the heights of rows that Excel measured itself in thousands of files.
const LINES: Readonly<Record<string, Readonly<Record<number, readonly [number, number]>>>> = {
  Arial: {
    11: [15, 15], 15: [19, 20], 16: [20, 21], 17: [22, 22], 19: [24, 24], 20: [26, 26], 21: [27, 27], 24: [31, 31], 27: [34, 35],
    29: [36, 37], 32: [40, 40], 37: [46, 47], 48: [59, 60],
  },
  'Times New Roman': { 13: [17, 18], 15: [19, 19], 16: [21, 21], 19: [25, 26], 21: [27, 27], 24: [31, 31], 27: [36, 35], 32: [40, 40] },
  'Arial Narrow': { 15: [22, 22], 16: [21, 21], 19: [24, 24], 21: [27, 27] },
  'Comic Sans MS': { 13: [20, 22], 15: [23, 24], 19: [28, 30], 27: [42, 42], 32: [50, 50] },
  Tahoma: { 13: [17, 17], 15: [19, 19], 19: [24, 24], 21: [26, 26], 24: [30, 30] },
  Verdana: { 16: [20, 20], 32: [39, 39] },
  SimSun: { 15: [18, 18], 16: [19, 19] }, '宋体': { 15: [18, 18], 16: [19, 19] },
  'MS PGothic': { 15: [18, 18] }, 'ＭＳ Ｐゴシック': { 15: [18, 18] },
};

// `text`: what is in the line, or in the part of it that has the font.
export type LineSizes = (fonts: Fonts, font: Font, text?: string) => LineSize;

export const EAST_ASIAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;

function remembered(make: (fonts: Fonts, font: Font, em: number, isAsian: boolean) => LineSize): LineSizes {
  const sizesOf = memoize((_fonts: Fonts) => new Map<string, LineSize>());
  return (fonts, font, text) => {
    const isAsian = text !== undefined && EAST_ASIAN.test(text), sizes = sizesOf(fonts), key = `${font.family}|${font.size}|${font.bold}|${font.italic}|${isAsian}`;
    let size = sizes.get(key);
    if (!size) sizes.set(key, (size = make(fonts, font, fromPixels(font.size), isAsian)));
    return size;
  };
}

// How far letters of a size in pixels reach up and down by Windows' older measures, which have no gap: fonts that name a large
// one have it in their ascent there.
function reach(fonts: Fonts, font: Font, em: number): { readonly up: number; readonly down: number } {
  const { ascent, descent, lineGap } = fonts.metrics({ ...font, size: em }), gap = lineGap > 0.1 * em ? lineGap : 0;
  return { up: Math.round(ascent + 0.915 * gap), down: Math.round(descent + 0.085 * gap) };
}

// A line of text in a cell, with the room Excel leaves above and below it. As many of these as there are lines make the
// automatic height of a row.
export const lineSize = remembered((fonts, font, size) => {
  const em = Math.round(size), { up, down } = reach(fonts, font, em), below = down + 1;
  const height = entryOf(LINES, font.family)?.[em]?.[font.bold ? 1 : 0] ?? up + below + (em > 30 ? 2 : 1);
  return { ascent: pixels(height - below), height: pixels(height) };
});

// The same in LibreOffice: only what the letters take, without a gap that the font asks for, in pixels that are a little smaller.
// Fonts that stand in for others count with what they have themselves.
export const openLineSize = remembered((fonts, font, em, isAsian) => {
  const family = (isAsian && fonts.families?.('漢', font).at(-1)) || font.family;
  const { ascent, descent } = fonts.metrics({ ...font, family, size: Math.round(em) }), up = Math.round(ascent), down = Math.round(descent);
  return { ascent: up * OPEN_PIXEL, height: (up + down) * OPEN_PIXEL };
});
const OPEN_PIXEL = 0.7467;                 // points, measured

// ---- on paper ----

// How much larger than on the screen (as we show it) rows and columns are where a sheet is printed.
export interface Paper {
  readonly rows: number;
  readonly columns: number;
}
export const SCREEN: Paper = { rows: 1, columns: 1 };

// As the default font has other widths on a printer than on Excel's screen it has other heights, and all rows follow: with
// Calibri 11 one of 15 points takes 14.52. This too is in the scales of files that are fitted to a page's height, and in
// the sizes of sheets that Excel has painted for Word. Columns have the printer's width already.
// Files that state lengths mean them.
export const paperOf = ({ styles, columnUnit }: Pick<Workbook, 'styles' | 'columnUnit'>, fonts: Fonts): Paper =>
  (columnUnit ? SCREEN : paperOfExcel(styles, fonts));

const paperOfExcel = memoize((styles: Workbook['styles'], fonts: Fonts): Paper => {
  const font = normalFont({ styles }), size = dotsOf(font.size) * DOT, { ascent, descent, lineGap } = fonts.metrics({ ...font, size });
  const line = dotsOf(ascent) + dotsOf(descent) + Math.floor(lineGap / DOT) + dotsOf(1);
  return { rows: (line * DOT) / lineSize(fonts, font).height, columns: 1 };
});

// So many whole units.
export const cut = (points: number, unit: number): number => Math.trunc(points / unit + 1e-6) * unit;
export const HUNDREDTH = 72 / 2540;        // of a millimeter
