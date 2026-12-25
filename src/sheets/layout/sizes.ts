// Excel's units: columns are measured in digits of the default font, and everything is whole pixels, 96 to the inch. The
// rules here explain the widths and automatic heights in thousands of files that Excel wrote.
//
// On the screen Excel draws letters fitted to pixels: a digit of Calibri 11 takes 7 of them instead of 7.4. On paper it
// takes 47 dots of a printer with 600 to the inch, and columns are wider in proportion, so that what fits on one fits on
// the other. The scales that Excel has saved for sheets fitted to a page's width say so: they hold for columns of this
// width in every other file, and hardly ever for those of the screen. We draw letters as they are everywhere, and so
// columns are always as wide as on paper.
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

// Fonts whose digits Excel draws from bitmaps, wider than their outlines say.
const DIGITS: Readonly<Record<string, number>> = { '宋体 11': 8, 'SimSun 11': 8, 'ＭＳ Ｐゴシック 11': 8, 'MS PGothic 11': 8 };

export interface Digit {
  readonly pixels: number;                 // of the widest digit, as Excel counts: whole ones
  readonly points: number;                 // what one of these pixels comes to on paper
  readonly exact?: boolean;                // widths are lengths, and not whole pixels
}

const DOT = 72 / 600;

export function digitOf(fonts: Fonts, font: Font): Digit {
  const width = Math.max(...Array.from('0123456789', (digit) => fonts.width(digit, font))), height = Math.round(font.size / DOT);
  const whole = DIGITS[`${font.family} ${font.size}`] ?? Math.max(1, Math.round(fromPixels(width)));
  return { pixels: whole, points: (Math.round((width / font.size) * height) * DOT) / whole || PIXEL };
}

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

// A line of text in a cell, with the room Excel leaves above and below it. As many of these as there are lines make the
// automatic height of a row.
export function lineSize(fonts: Fonts, font: Font): LineSize {
  const sizes = sizesOf(fonts), key = `${font.family}|${font.size}|${font.bold}|${font.italic}`;
  let size = sizes.get(key);
  if (!size) {
    const em = Math.round(fromPixels(font.size)), { ascent, descent, lineGap } = fonts.metrics({ ...font, size: pixels(em) });
    // The gap goes above the letters, as everywhere in Office.
    const above = Math.round(fromPixels(ascent)) + Math.round(fromPixels(lineGap)) + 1;
    const below = Math.round(fromPixels(descent)) + (em > 29 ? 2 : 1);
    sizes.set(key, (size = { ascent: pixels(above), height: pixels(above + below) }));
  }
  return size;
}

const sizesOf = memoize((_fonts: Fonts) => new Map<string, LineSize>());
