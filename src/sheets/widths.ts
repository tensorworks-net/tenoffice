// Widths of columns: Excel's files count them in digits of the default font, with the room beside the text in it, and so does
// the model. Everyone else measures them. What was read from a length says so with `Workbook.columnUnit`, for it to come back as
// it was: there a digit is always 7 pixels, as one of Calibri 11 is on the screen.
import { fromPixels, pixels } from '../core/units.ts';
import { digitPixels } from './digits.ts';
import { styleFormat } from './format.ts';
import type { CellFont, Sheet, Workbook } from './model.ts';

export const COLUMN_UNIT = pixels(7);      // points
export const USUAL_COLUMN = 64 / 7;         // of columns, if a sheet does not say: 64 pixels

export const widthOfPoints = (points: number): number => Math.max(0, Math.round((points / COLUMN_UNIT) * 10_000) / 10_000);

// ECMA-376 part 1, 18.3.1.13: from what files say to pixels and back.
export const columnPixels = (width: number, digit: number): number => Math.trunc(((256 * width + Math.trunc(128 / digit)) / 256) * digit);
export const columnWidth = (pixels: number, digit: number): number => Math.trunc((pixels / digit) * 256) / 256;

// Room beside the text, on each side; the line of the grid takes another pixel on the right.
export const paddingPixels = (digit: number): number => Math.ceil(digit / 4);

// Of columns about which nothing is said: so many digits, up to the next multiple of 8 pixels.
export const usualColumnPixels = (digit: number, digits = 8): number => Math.ceil((digits * digit + 2 * paddingPixels(digit) + 1) / 8) * 8;

// Lengths for the widths in a workbook, in points, and widths for lengths.
export interface Widths {
  toPoints(width: number): number;
  toWidth(points: number): number;
  usual(defaults: Sheet['defaults']): number; // points of a column about which nothing is said
}

export const LENGTHS: Widths = inUnits(COLUMN_UNIT);

function inUnits(unit: number): Widths {
  const toPoints = (width: number): number => Math.round(width * unit * 100) / 100;
  return { toPoints, toWidth: widthOfPoints, usual: (defaults) => toPoints(defaults?.columnWidth ?? USUAL_COLUMN) };
}

type Counted = Pick<Workbook, 'styles' | 'columnUnit'>;
const digitIn = ({ styles }: Counted): number => digitPixels(styleFormat(styles).font);

export function widthsIn(workbook: Counted): Widths {
  if (workbook.columnUnit) return inUnits(workbook.columnUnit);
  const digit = digitIn(workbook), toPoints = (width: number): number => pixels(columnPixels(width, digit));
  return {
    toPoints, toWidth: (points) => columnWidth(Math.round(fromPixels(points)), digit),
    usual: (defaults) => (defaults?.columnWidth === undefined ? pixels(usualColumnPixels(digit, defaults?.baseColumnWidth)) : toPoints(defaults.columnWidth)),
  };
}

// With the widths as Excel's files have them, where they were lengths.
export function inDigits(workbook: Workbook): Workbook {
  const { columnUnit, ...rest } = workbook, digit = digitIn(workbook);
  if (!columnUnit || columnUnit === pixels(digit)) return workbook;
  const { toWidth } = widthsIn(rest), width = (given: number): number => toWidth(given * columnUnit);
  const sheets = workbook.sheets.map((sheet): Sheet => {
    const { defaults } = sheet;
    let { grid } = sheet;
    for (const { at, count, info } of grid.columnInfos) if (info.width !== undefined) grid = grid.edited({ columns: { width: width(info.width) }, at, count });
    return { ...sheet, grid, ...(defaults?.columnWidth !== undefined && { defaults: { ...defaults, columnWidth: width(defaults.columnWidth) } }) };
  });
  return { ...rest, sheets };
}

// How high a row is that says nothing, in a sheet that says nothing, in points: by the font of the style Normal.
export const usualHeight = ({ size = 10 }: CellFont = {}): number =>
  (size === 10 ? 12.75 : size === 11 ? 15 : Math.round(size * 1.3 * 4) / 4);
