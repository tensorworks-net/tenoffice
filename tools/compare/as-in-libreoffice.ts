// What LibreOffice does otherwise than Excel and Word do, whom the layout follows: the sizes of rows and columns, and of lines in a
// grid. A sheet with columns a little wider would hardly have a word in the place where the reference has it, however right it is.
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { cellRulesOf } from '../../src/sheets/layout/cell-rules.ts';
import { geometryOf } from '../../src/sheets/layout/geometry.ts';
import { measureRows } from '../../src/sheets/layout/heights.ts';
import { looksOf } from '../../src/sheets/layout/look.ts';
import { type HeaderRun, layoutHeader, parseHeader } from '../../src/sheets/layout/print/header-footer.ts';
import { layoutOf } from '../../src/sheets/layout/print/plan.ts';
import { cut, HUNDREDTH, normalFont, PIXEL, SCREEN } from '../../src/sheets/layout/sizes.ts';
import type { PageSetup, RowInfo, Sheet, Workbook } from '../../src/sheets/model.ts';
import type { WordDocument } from '../../src/word/model.ts';

const TWIPS = 20;                          // of a point
const MEASURED = 201;                      // rows
const USUAL_ROW = 12.8, MOST_ROWS = 10_000; // that are measured

// The workbook as LibreOffice prints it, for comparing with that. Measured in its PDFs:
// - a digit takes whole twips (Calibri 11 has 111, of 111.504), and a width is so many digits, not rounded to pixels; columns
//   without one have 5 pixels more than their digits, or in xls a part of a digit that depends on the font: about one
// - rows have the height in the file, in formats since 2007 cut to whole pixels if it was not set by hand, and are printed in whole
//   hundredths of a millimeter. Where the file says nothing they are those of its own sheets, whatever the font is
// - in formats since 2007 a height that was not set by hand only says that the row was measured, and it is measured again: not lower than usual
// - the paper of an xlsb and whether it lies on its side are not looked at (all 100 of the corpus come out as A4)
// - a header takes more room than the file gives it, by what its lines are higher than the size of their font
// - of an OpenDocument only the first rows are measured, and those after them have the height in the file
export function asInLibreOffice(workbook: Workbook, fonts: Fonts, format = 'xlsx'): Workbook {
  if (workbook.columnUnit) return { ...workbook, sheets: workbook.sheets.map((_, index) => withRowsOfFile(workbook, index, fonts)) };
  const font = normalFont(workbook), digit = Math.ceil(fonts.width('0', font) * TWIPS - 0.51), inPixels = !OLD.has(format);
  const more = inPixels ? (5 * PIXEL * TWIPS) / digit : (40960 / Math.max(font.size * TWIPS - 15, 60) + 50) / 256;
  const height = (points: number, custom = false): number => cut(inPixels && !custom ? cut(points, PIXEL) : points, HUNDREDTH);
  const alike: Workbook = {
    ...workbook, columnUnit: digit / TWIPS,
    sheets: workbook.sheets.map(({ grid, defaults, ...sheet }) => ({
      ...sheet, ...(sheet.page && { page: withRoom({ ...sheet.page, ...(format === 'xlsb' && { paper: undefined, landscape: false }) }, workbook, fonts) }),
      grid: grid.rowInfos.reduce((all, { at, count, info }) => (info.height ? all.edited({ rows: { height: height(info.height, info.custom) }, at, count }) : all), grid),
      defaults: {
        columnWidth: (defaults?.baseColumnWidth ?? 8) + more, ...defaults, rowHeight: height(defaults?.rowHeight ?? USUAL_ROW),
      },
    })),
  };
  return withFittedRoom(inPixels ? { ...alike, sheets: alike.sheets.map((_, index) => withRowsMeasured(alike, index, fonts)) } : alike, fonts);
}
const OLD: ReadonlySet<string> = new Set(['xls', 'xlt']);

// Its headers begin where the file has them and push the cells away, by the height of their lines more than was reckoned for them.
function withRoom(given: PageSetup, workbook: Workbook, fonts: Fonts): PageSetup {
  const page = given.headerFooter ? { ...given, headerFooter: { ...given.headerFooter, alignWithMargins: true } } : given; // which all are there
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

function withRowsMeasured(workbook: Workbook, index: number, fonts: Fonts): Sheet {
  const sheet = workbook.sheets[index]!, { grid, defaults: { rowHeight: least = USUAL_ROW } = {} } = sheet, last = Math.min(grid.used?.bottom ?? -1, MOST_ROWS);
  const again = grid.rowInfos.filter(({ at, info }) => info.height !== undefined && !info.custom && !info.hidden && at <= last);
  if (!again.length) return sheet;
  const bare = again.reduce((all, { at, count }) => all.edited({ rows: { height: null }, at, count }), grid);
  const own: Workbook = { ...workbook, dialect: 'opendocument', sheets: workbook.sheets.with(index, { ...sheet, grid: bare }) }, geometry = geometryOf(own, own.sheets[index]!, fonts);
  measureRows(own, index, geometry, again[0]!.at, last, { fonts, paper: SCREEN });
  let measured = grid;
  for (const { at, count } of again) for (let row = at; row < at + count && row <= last; row++) measured = measured.edited({ rows: { height: Math.max(least, geometry.rows.size(row)) }, at: row, count: 1 });
  return { ...sheet, grid: measured };
}

// Of an OpenDocument: neighbors that are measured alike get that height together, if it makes a difference on the screen for one of them.
function withRowsOfFile(workbook: Workbook, index: number, fonts: Fonts): Sheet {
  const sheet = workbook.sheets[index]!, { grid, defaults = {} } = sheet, { rowHeight: usual } = defaults, { settled } = cellRulesOf(workbook);
  const said = (row: number): RowInfo => ({ height: usual, ...grid.row(row) }), isMeasured = (row: number): boolean => { const { custom, hidden } = said(row); return !custom && !hidden; };
  const bare = grid.rowInfos.reduce((all, { at, count, info }) => (info.custom || info.hidden ? all : all.edited({ rows: { height: null }, at, count })), grid);
  const own: Workbook = { ...workbook, sheets: workbook.sheets.with(index, { ...sheet, grid: bare, defaults: { ...defaults, rowHeight: undefined } }) }, { rows } = geometryOf(own, own.sheets[index]!, fonts);
  const end = Math.min(MEASURED, (grid.used?.bottom ?? -1) + 1);
  measureRows(own, index, geometryOf(own, own.sheets[index]!, fonts), 0, end - 1, { fonts, paper: SCREEN });
  let result = grid;
  for (let from = 0, to = 0; from < end; from = to + 1) {
    to = from;
    if (!isMeasured(from)) continue;
    const height = rows.size(from);
    while (to + 1 < end && isMeasured(to + 1) && rows.size(to + 1) === height) to++;
    const all = Array.from({ length: to - from + 1 }, (_, i) => from + i), isNew = all.some((row) => settled(height, said(row).height ?? height) === height);
    if (isNew) result = result.edited({ rows: { height, custom: true }, at: from, count: all.length });
    else for (const row of all) result = result.edited({ rows: { height: settled(height, said(row).height!), custom: true }, at: row, count: 1 });
  }
  const count = (grid.used?.bottom ?? 0) + 1 - MEASURED;
  if (count <= 0) return { ...sheet, grid: result };
  if (usual) result = result.edited({ rows: { height: usual, custom: true }, at: MEASURED, count });
  return { ...sheet, grid: grid.rowInfos.reduce((all, { at, count, info: { height } }) => {
    const from = Math.max(at, MEASURED);
    return height !== undefined && at + count > from ? all.edited({ rows: { height, custom: true }, at: from, count: at + count - from }) : all;
  }, result) };
}

// Lines in fonts of East Asia are higher in Word by a part of their height, and more of them take two lines of the grid. LibreOffice does
// that only in paragraphs outside of a grid, going by its PDF of lines in five fonts and sizes: Noto Sans takes 1.84 of the size there, and in
// a grid of 15.6 points one line at size 10.5, which is 1.45 of it.
export function linesAsInLibreOffice(document: WordDocument): WordDocument {
  const { settings } = document;
  return { ...document, settings: { ...settings, plainEastAsianLines: settings.plainEastAsianLines ?? 'inGrid' } };
}
