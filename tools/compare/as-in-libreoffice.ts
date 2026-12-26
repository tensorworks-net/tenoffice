// LibreOffice's sizes of rows and columns. The layout has Excel's, and a sheet with columns a little wider would hardly have a word in
// the place where the reference has it, however right it is.
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { cut, HUNDREDTH, normalFont, PIXEL } from '../../src/sheets/layout/sizes.ts';
import type { Workbook } from '../../src/sheets/model.ts';

const TWIPS = 20;                          // of a point

// The workbook as LibreOffice prints it, for comparing with that. Measured in its PDFs:
// - a digit takes whole twips (Calibri 11 has 111, of 111.504), and a width is so many digits, not rounded to pixels; columns
//   without one have 5 pixels more than their digits, or in xls a part of a digit that depends on the font: about one
// - rows have the height in the file, in formats since 2007 cut to whole pixels if it was not set by hand, and are printed in whole
//   hundredths of a millimeter
export function asInLibreOffice(workbook: Workbook, fonts: Fonts, format = 'xlsx'): Workbook {
  if (workbook.columnUnit) return workbook;
  const font = normalFont(workbook), digit = Math.ceil(fonts.width('0', font) * TWIPS - 0.51), inPixels = !OLD.has(format);
  const more = inPixels ? (5 * PIXEL * TWIPS) / digit : (40960 / Math.max(font.size * TWIPS - 15, 60) + 50) / 256;
  const height = (points: number, custom = false): number => cut(inPixels && !custom ? cut(points, PIXEL) : points, HUNDREDTH);
  return {
    ...workbook, columnUnit: digit / TWIPS,
    sheets: workbook.sheets.map(({ grid, defaults, ...sheet }) => ({
      ...sheet, grid: grid.rowInfos.reduce((all, { at, count, info }) => (info.height ? all.edited({ rows: { height: height(info.height, info.custom) }, at, count }) : all), grid),
      defaults: {
        columnWidth: (defaults?.baseColumnWidth ?? 8) + more, ...defaults, ...(defaults?.rowHeight && { rowHeight: height(defaults.rowHeight) }),
      },
    })),
  };
}
const OLD: ReadonlySet<string> = new Set(['xls', 'xlt']);
