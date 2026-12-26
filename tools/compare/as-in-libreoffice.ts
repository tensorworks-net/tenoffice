// What LibreOffice does otherwise than Excel and Word do, whom the layout follows: the sizes of rows and columns, and of lines in a
// grid. A sheet with columns a little wider would hardly have a word in the place where the reference has it, however right it is.
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { looksOf } from '../../src/sheets/layout/look.ts';
import { type HeaderRun, layoutHeader, parseHeader } from '../../src/sheets/layout/print/header-footer.ts';
import { layoutOf } from '../../src/sheets/layout/print/plan.ts';
import { cut, HUNDREDTH, normalFont, PIXEL, SCREEN } from '../../src/sheets/layout/sizes.ts';
import type { PageSetup, Sheet, Workbook } from '../../src/sheets/model.ts';
import type { WordDocument } from '../../src/word/model.ts';

const TWIPS = 20;                          // of a point
const MEASURED = 201;                      // rows
const USUAL_ROW = 12.8;

// The workbook as LibreOffice prints it, for comparing with that. Measured in its PDFs:
// - a digit takes whole twips (Calibri 11 has 111, of 111.504), and a width is so many digits, not rounded to pixels; columns
//   without one have 5 pixels more than their digits, or in xls a part of a digit that depends on the font: about one
// - rows have the height in the file, in formats since 2007 cut to whole pixels if it was not set by hand, and are printed in whole
//   hundredths of a millimeter. Where the file says nothing they are those of its own sheets, whatever the font is
// - the paper of an xlsb and whether it lies on its side are not looked at (all 100 of the corpus come out as A4)
// - a header takes more room than the file gives it, by what its lines are higher than the size of their font
// - of an OpenDocument only the first rows are measured, and those after them have the height in the file
export function asInLibreOffice(workbook: Workbook, fonts: Fonts, format = 'xlsx'): Workbook {
  if (workbook.columnUnit) return { ...workbook, sheets: workbook.sheets.map((sheet) => ({ ...sheet, grid: withRowsOfFile(sheet) })) };
  const font = normalFont(workbook), digit = Math.ceil(fonts.width('0', font) * TWIPS - 0.51), inPixels = !OLD.has(format);
  const more = inPixels ? (5 * PIXEL * TWIPS) / digit : (40960 / Math.max(font.size * TWIPS - 15, 60) + 50) / 256;
  const height = (points: number, custom = false): number => cut(inPixels && !custom ? cut(points, PIXEL) : points, HUNDREDTH);
  return withFittedRoom({
    ...workbook, columnUnit: digit / TWIPS,
    sheets: workbook.sheets.map(({ grid, defaults, ...sheet }) => ({
      ...sheet, ...(sheet.page && { page: withRoom({ ...sheet.page, ...(format === 'xlsb' && { paper: undefined, landscape: false }) }, workbook, fonts) }),
      grid: grid.rowInfos.reduce((all, { at, count, info }) => (info.height ? all.edited({ rows: { height: height(info.height, info.custom) }, at, count }) : all), grid),
      defaults: {
        columnWidth: (defaults?.baseColumnWidth ?? 8) + more, ...defaults, rowHeight: height(defaults?.rowHeight ?? USUAL_ROW),
      },
    })),
  }, fonts);
}
const OLD: ReadonlySet<string> = new Set(['xls', 'xlt']);

// Its headers begin where the file has them and push the cells away, by the height of their lines more than was reckoned for them.
function withRoom(page: PageSetup, workbook: Workbook, fonts: Fonts): PageSetup {
  const { margins, headerFooter: { oddHeader = '', oddFooter = '' } = {} } = page;
  if (!margins) return page;
  const more = (text: string, room: number): number => {
    const parts = parseHeader(text), reckoned = Math.max(...Object.values(parts).map((runs) => sizeOf(runs, normalFont(workbook).size)));
    if (!text || reckoned > room) return 0;                // it stays in its room, and runs into the cells
    return layoutHeader(parts, 10_000, FACTS, looksOf(workbook, fonts), fonts).height - reckoned;
  };
  const { top, bottom, header, footer } = margins;
  return { ...page, margins: { ...margins, top: top + more(oddHeader, top - header), bottom: bottom + more(oddFooter, bottom - footer) } };
}

// Where a sheet is fitted to pages, that room becomes smaller together with the cells.
function withFittedRoom(workbook: Workbook, fonts: Fonts): Workbook {
  const sheets = workbook.sheets.map((sheet, index): Sheet => {
    const { page: { margins, headerFooter: { oddHeader, oddFooter } = {}, fitWidth, fitHeight } = {} } = sheet;
    if (!margins || (!oddHeader && !oddFooter) || (fitWidth ?? fitHeight) === undefined) return sheet;
    const at = (scale: number): Sheet => ({
      ...sheet, page: { ...sheet.page, margins: {
        ...margins, ...(oddHeader && { top: margins.header + (margins.top - margins.header) * scale }), ...(oddFooter && { bottom: margins.footer + (margins.bottom - margins.footer) * scale }),
      } },
    });
    let scale = 1;                         // the more room there is the larger it gets
    for (let time = 0; time < 3; time++) scale = layoutOf({ ...workbook, sheets: workbook.sheets.with(index, at(scale)) }, index, { fonts, paper: SCREEN, emptyPages: false }).scale;
    return at(scale);
  });
  return { ...workbook, sheets };
}
const FACTS = { page: 1, pages: () => 1, sheet: 'Sheet', file: 'doc', now: new Date(0), pictures: {} };

// The largest sizes of the lines, one after the other.
function sizeOf(runs: readonly HeaderRun[], usual: number): number {
  const lines = [0];
  for (const run of runs) {
    ('text' in run ? run.text : 'x').split('\n').forEach((text, i) => {
      if (i) lines.push(0);
      lines.push(Math.max(lines.pop()!, text ? run.font.size ?? usual : 0));
    });
  }
  return lines.reduce((sum, size) => sum + (size || usual), 0);
}

function withRowsOfFile({ grid, defaults }: Sheet): Sheet['grid'] {
  const count = (grid.used?.bottom ?? 0) + 1 - MEASURED;
  if (count <= 0) return grid;
  const usual = defaults?.rowHeight ? grid.edited({ rows: { height: defaults.rowHeight, custom: true }, at: MEASURED, count }) : grid;
  return grid.rowInfos.reduce((all, { at, count, info: { height } }) => {
    const from = Math.max(at, MEASURED);
    return height !== undefined && at + count > from ? all.edited({ rows: { height, custom: true }, at: from, count: at + count - from }) : all;
  }, usual);
}

// Lines in fonts of East Asia are higher in Word by a part of their height, and more of them take two lines of the grid. LibreOffice does
// that only in paragraphs outside of a grid, going by its PDF of lines in five fonts and sizes: Noto Sans takes 1.84 of the size there, and in
// a grid of 15.6 points one line at size 10.5, which is 1.45 of it.
export function linesAsInLibreOffice(document: WordDocument): WordDocument {
  const { settings } = document;
  return { ...document, settings: { ...settings, plainEastAsianLines: settings.plainEastAsianLines ?? 'inGrid' } };
}
