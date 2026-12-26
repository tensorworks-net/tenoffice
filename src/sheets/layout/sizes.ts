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
import { EXTRA_DIGITS, PAPER_DIGITS, PAPER_LINES, PAPER_POINTS, SAME_FONTS, SCREEN_LINES, SCREEN_PIXELS } from './excel-lines.ts';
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
  'SimSun 11': 8, 'SimSun 12': 8, 'PMingLiU 12': 8, 'MS PGothic 11': 8,
};

export interface Digit {
  readonly pixels: number;                 // of the widest digit, as Excel counts: whole ones
  readonly points: number;                 // what one of these pixels comes to on paper
  readonly exact?: boolean;                // widths are lengths, and not whole pixels
}

export const DOT = 72 / 600;               // of a printer
const dotsOf = (length: number): number => Math.round(length / DOT);

// How wide the widest digit is, for letters of size 1.
const digitWidth = (fonts: Fonts, font: Font): number => Math.max(...Array.from('0123456789', (digit) => fonts.width(digit, font))) / font.size;
export const digitOnPaper = (fonts: Fonts, font: Font): number => Math.round(digitWidth(fonts, font) * dotsOf(font.size)); // dots

export function digitOf(fonts: Fonts, given: Font): Digit {
  const font = onWindows(fonts, given), whole = DIGITS[`${font.family} ${font.size}`] ?? Math.max(1, Math.round(digitWidth(fonts, font) * Math.round(fromPixels(font.size))));
  return { pixels: whole, points: ((asked(PAPER_DIGITS, font) ?? digitOnPaper(fonts, font)) * DOT) / whole || PIXEL };
}

// The font that Excel takes for one: its own by another name, and Arial for what Windows does not have. The tables leave out those whose
// lines are as their outlines say. `knows` does not count what has the same widths, as Carlito and Caladea have.
const AS_DRAWN = ['Calibri', 'Calibri Light', 'Cambria'];
const NAMES = new Map([...[...[SCREEN_LINES, PAPER_LINES].flatMap(Object.keys), ...AS_DRAWN].map((name) => [name, name] as const), ...Object.entries(SAME_FONTS)].map(([name, family]) => [name.toLowerCase(), family]));
const onWindows = (fonts: Fonts, font: Font): Font => {
  const family = NAMES.get(font.family.toLowerCase()) ?? (fonts.knows?.(font) === false ? 'Arial' : font.family);
  return family === font.family ? font : { ...font, family };
};

// What Excel answered for a default font on paper, in dots. For other sizes in proportion to the nearest, but for `fixed` ones.
function asked(table: Readonly<Record<string, readonly number[]>>, { family, size }: Font, fixed = 0): number | undefined {
  const known = (entryOf(table, family) ?? []).flatMap((dots, i) => (dots ? [{ dots, points: PAPER_POINTS[i]! }] : []));
  if (!known.length) return undefined;
  const { dots, points } = known.reduce((best, one) => (Math.abs(one.points - size) < Math.abs(best.points - size) ? one : best));
  return Math.round(((dots - fixed) * dotsOf(size)) / dotsOf(points)) + fixed;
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

// Where that is not what the font's measures come to: in fonts that were asked for in Excel itself.
function fittedLine({ family, bold }: Font, em: number): number | undefined {
  const [regular, heavy = regular] = entryOf(SCREEN_LINES, family)?.split(' ') ?? [], digits = bold ? heavy : regular;
  const next = SCREEN_PIXELS.findIndex((pixels) => pixels >= em), more = (i: number): number => EXTRA_DIGITS.indexOf(digits![i]!);
  if (!digits || next < 0 || em < SCREEN_PIXELS[0]) return undefined;
  const above = SCREEN_PIXELS[next]!, below = SCREEN_PIXELS[next - 1] ?? above;
  return em + (above === em ? more(next) : Math.round(more(next - 1) + ((more(next) - more(next - 1)) * (em - below)) / (above - below)));
}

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
export const lineSize = remembered((fonts, given, size) => {
  const font = onWindows(fonts, given), em = Math.round(size), rule = ruleOnScreen(fonts, font, em), height = fittedLine(font, em) ?? rule.height;
  return { ascent: pixels(height - rule.below), height: pixels(height) };
});
// What the font's measures come to, in pixels.
export function ruleOnScreen(fonts: Fonts, font: Font, em: number): { readonly height: number; readonly below: number } {
  const { up, down } = reach(fonts, font, em), below = down + 1;
  return { height: up + below + (em < 10 ? 0 : em <= 30 ? 1 : em < 56 ? 2 : 3), below };
}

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
  readonly printer?: number;               // Excel's: how large the sheet is on it, for what goes by its dots, which do not grow with the sheet
}
export const SCREEN: Paper = { rows: 1, columns: 1 };

// A length of the sheet on paper, before the sheet is made larger or smaller. Excel's rows and columns are whole dots of the
// printer, and then again so in the size they are printed in (all of 232 rows in 60 workbooks).
export const printed = (length: number, share: number, scale: number | undefined): number =>
  (scale === undefined ? length * share : (Math.round(Math.round((length * share) / DOT + 1e-6) * scale + 1e-6) * DOT) / scale);

// As the default font has other widths on a printer than on Excel's screen it has other heights, and all rows follow: with
// Calibri 11 one of 15 points takes 14.52. This too is in the scales of files that are fitted to a page's height, and in
// the sizes of sheets that Excel has painted for Word. Columns have the printer's width already.
// Files that state lengths mean them.
export const paperOf = ({ styles, columnUnit }: Pick<Workbook, 'styles' | 'columnUnit'>, fonts: Fonts): Paper =>
  (columnUnit ? SCREEN : paperOfExcel(styles, fonts));

const paperOfExcel = memoize((styles: Workbook['styles'], fonts: Fonts): Paper => {
  const font = onWindows(fonts, normalFont({ styles })), line = asked(PAPER_LINES, font, AROUND) ?? ruleOnPaper(fonts, font);
  return { rows: (Math.trunc((100 * line) / Math.round(lineSize(fonts, font).height / PIXEL)) / 100) * (DOT / PIXEL), columns: 1, printer: 1 }; // that Excel counts in hundredths
});
// In dots.
const AROUND = dotsOf(1);                  // above and below the letters
export function ruleOnPaper(fonts: Fonts, font: Font): number {
  const { ascent, descent, lineGap } = fonts.metrics({ ...font, size: dotsOf(font.size) * DOT });
  return dotsOf(ascent) + dotsOf(descent) + Math.floor(lineGap / DOT) + AROUND;
}

// Where Excel begins with a sheet on paper, however large it is printed: the middle of the line at its edge, from the margins,
// or from where it would be exactly in the middle between them.
export const PRINTED_AT = { x: 5.5 * DOT, y: 4.5 * DOT } as const, PRINTED_IN_MIDDLE = -3.2 * DOT;

// What it keeps free of a page for the lines at the edges (from the scales that Excel saved for 1,733 sheets on one page each).
export const EDGES = 10 * DOT;
// How thick its lines are around the grid and between headings, in every size.
export const OUTER_LINE = 8 * DOT;

// The room beside text there: a quarter of a digit of the cell's own font, in whole dots. All to a tenth of a dot on the left in 74
// workbooks with other fonts, in three sizes; on the right and in the middle it goes with how Excel rounds letters. Lines that are
// broken may be 3 dots longer, asked with words of all lengths. `fonts`: as the printer has them (print/in-dots.ts).
export function printedRoom(fonts: Fonts, font: Font, scale: number): { readonly before: number; readonly after: number; readonly middle: number; readonly longer: number } {
  const dot = DOT / scale, quarter = Math.ceil((digitWidth(fonts, font) * font.size) / dot / 4 - 1e-6);
  return { before: (quarter + 3.5) * dot, after: (quarter + 4.5) * dot, middle: 3.7 * dot, longer: 3 * dot };
}

// So many whole units.
export const cut = (points: number, unit: number): number => Math.trunc(points / unit + 1e-6) * unit;
export const HUNDREDTH = 72 / 2540;        // of a millimeter
