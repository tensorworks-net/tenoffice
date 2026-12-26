// Where the cells of a sheet are, in points from its top left corner, at normal zoom. Rows about whose height the file
// says nothing are as high as their text needs. A sheet can have a million of those, so a row is measured when it is about
// to be seen (`measure`) and counts as an ordinary one until then: what is far down may still move a little.
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { ColumnInfo, RowInfo, Sheet, Workbook } from '../model.ts';
import type { Stretches } from '../stretches.ts';
import { type Axis, axisOf } from './axis.ts';
import { looksOf } from './look.ts';
import { memoize } from './memo.ts';
import { cellRulesOf } from './cell-rules.ts';
import { type Digit, digitOfUnit, isKnown, type LineSize, normalFont, type Paper, PIXEL, printed, usualColumnPixels, widthToPoints } from './sizes.ts';

export interface SheetGeometry {
  readonly rows: Axis;
  readonly columns: Axis;                  // from the first column on, which in a sheet from right to left is the rightmost
  readonly rtl: boolean;
  readonly digit: Digit;                   // to convert widths: `widthToPoints`, `pointsToWidth`
  readonly paper?: Paper;                  // what lengths in it are multiplied by, as those that hold drawings
}

// What a sheet's columns measure if it does not say.
const usualWidth = ({ defaults = {} }: Pick<Sheet, 'defaults'>, digit: Digit): number =>
  (defaults.columnWidth === undefined ? usualColumnPixels(digit.pixels, defaults.baseColumnWidth) * digit.points
    : widthToPoints(defaults.columnWidth, digit));

const NO_DEFAULTS: NonNullable<Sheet['defaults']> = {};

// What a column would take if it were not hidden.
export function widthIfShown({ grid, defaults = NO_DEFAULTS }: Pick<Sheet, 'grid' | 'defaults'>, column: number, digit: Digit): number {
  const { width } = grid.column(column) ?? {};
  return width === undefined ? usualWidth({ defaults }, digit) : widthToPoints(width, digit);
}

const columnsOf = memoize((infos: Stretches<ColumnInfo>, defaults: NonNullable<Sheet['defaults']>, digit: Digit): Axis => {
  const usual = usualWidth({ defaults }, digit);
  const size = ({ hidden, width }: ColumnInfo): number => (hidden ? 0 : width === undefined ? usual : widthToPoints(width, digit));
  return axisOf(MAX_COLUMNS, usual, infos.map(({ at, count, info }) => [at, count, size(info)] as const));
});
const doubled = memoize((columns: Axis): Axis =>
  axisOf(MAX_COLUMNS, 0, Array.from({ length: MAX_COLUMNS }, (_, i) => [i, 1, 2 * columns.size(i)] as const)));

// ---- heights ----

// What becomes of the heights in a file that were not set by hand.
export interface HeightRule {
  readonly again: boolean;                 // they are measured again,
  readonly usual?: number;                 // and this is the least then, instead of what the sheet has as its default
  readonly holds?: boolean;                // all rows have the default height, whatever is in them
}
const KEPT: HeightRule = { again: false }, AGAIN: HeightRule = { again: true }, HOLDS: HeightRule = { again: false, holds: true };

// A height that was chosen for all rows holds for those that are not in the file, and for the others only as long as none of them has
// a height of its own: so in Excel 2021, in 25 workbooks.
const holdsForAll = memoize((infos: Stretches<RowInfo>, { custom }: NonNullable<Sheet['defaults']>): boolean =>
  custom === true && infos.map(({ info }) => info.height).every((height) => height === undefined));

// Excel measures all rows again when it opens a file, but those set by hand (asked with 12 workbooks of ours and 60 real ones).
// That comes to what the file says, unless this was saved where a row of the default font has another height, as on a screen with
// other dots, on a Mac, or by a program that names some height. Only if we have the measures of that font: the file knows better
// than one that stands in for it.
export const heightRule = (workbook: Workbook, { grid, defaults }: Pick<Sheet, 'grid' | 'defaults'>, fonts: Fonts): HeightRule => {
  if (defaults && holdsForAll(grid.rowInfos, defaults)) return HOLDS;
  const { measuresAgain } = cellRulesOf(workbook);
  if (measuresAgain !== 'elsewhere') return measuresAgain === 'always' ? AGAIN : KEPT;
  const { normal } = looksOf(workbook, fonts), font = normalFont(workbook);
  if (defaults?.rowHeight && Math.abs(defaults.rowHeight - normal.height) < 0.1) return KEPT;
  return isKnown(fonts, font) ? fromElsewhere(normal) : KEPT;
};
// Several lines of the default font as they are here: so high was the row where it was measured last, and it would be again. Excel's
// letters on the screen have whole pixels, so it breaks some lines where we would not.
const isWhole = (height: number, line = Infinity): boolean => height > 1.5 * line && Math.abs(height / line - Math.round(height / line)) < 1e-3;
const fromElsewhere = memoize(({ height }: LineSize): HeightRule => ({ again: true, usual: height }));

// Before anything is measured.
const rowsOf = memoize((infos: Stretches<RowInfo>, defaults: NonNullable<Sheet['defaults']>, normal: LineSize, { usual }: HeightRule): Axis => {
  const { rowHeight = normal.height, custom } = defaults, share = custom ? 1 : (usual ?? rowHeight) / rowHeight, absent = custom ? rowHeight : usual ?? rowHeight;
  const size = (info: RowInfo): number => (info.hidden ? 0 : info.height === undefined ? usual ?? rowHeight : info.custom || isWhole(info.height, usual) ? info.height : info.height * share);
  return axisOf(MAX_ROWS, defaults.zeroHeight ? 0 : absent, infos.map(({ at, count, info }) => [at, count, size(info)] as const));
});

// Whether a row's height follows its text.
export const isAutomatic = ({ grid, defaults }: Pick<Sheet, 'grid' | 'defaults'>, row: number, { again, usual, holds }: HeightRule): boolean => {
  const info = grid.row(row);
  return !holds && (info ? !info.hidden && (info.height === undefined || (again && !info.custom && !isWhole(info.height, usual))) : !defaults?.zeroHeight);
};

// The last geometry of each sheet of a workbook, by its id, for what was measured to be known after an edit.
const latest = memoize((_styles: Workbook['styles'], _fonts: Fonts) => new Map<string, { readonly base: Axis; readonly rows: Axis }>());

export const geometryOf = (workbook: Workbook, sheet: Sheet, fonts: Fonts): SheetGeometry => {
  const { digit: usual, normal } = looksOf(workbook, fonts), defaults = sheet.defaults ?? NO_DEFAULTS;
  const digit = workbook.columnUnit ? digitOfUnit(workbook.columnUnit) : usual;
  const { columnInfos, rowInfos } = sheet.grid, rule = heightRule(workbook, sheet, fonts);
  const columns = columnsOf(columnInfos, defaults, digit), base = rowsOf(rowInfos, defaults, normal, rule);
  return makeGeometry(sheet, digit, latest(workbook.styles, fonts), columns, base, rule);
};

const makeGeometry = memoize((
  sheet: Sheet, digit: Digit, known: ReturnType<typeof latest>, columns: Axis, base: Axis, rule: HeightRule,
): SheetGeometry => {
  const before = known.get(sheet.id), rows = (before?.base === base ? before.rows : base).copy();
  if (before && before.base !== base) {
    for (const [row, height] of before.rows.resized()) if (isAutomatic(sheet, row, rule)) rows.resize(row, height);
  }
  known.set(sheet.id, { base, rows });
  return { rows, columns: sheet.view?.formulas ? doubled(columns) : columns, rtl: sheet.view?.rtl === true, digit };
});

// What is on a printed page. What was measured on the screen counts there too.
export function onPaper(geometry: SheetGeometry, paper: Paper, widest = Infinity): SheetGeometry {
  const { digit } = geometry, { rows, columns, printer } = paper;
  if (rows === 1 && columns === 1 && printer === undefined) return geometry;
  return {
    ...geometry, rows: geometry.rows.mapped((size) => printed(size, rows, printer)), columns: geometry.columns.mapped((size) => Math.min(printed(size, columns, printer), widest)), digit: { ...digit, points: digit.points * columns },
    paper: { rows, columns: digit.exact ? columns : (digit.points * columns) / PIXEL },
  };
}

// ---- places ----

// The left edge of a column. In a sheet that runs from right to left, places to the left of its beginning are negative.
export const leftOf = ({ columns, rtl }: SheetGeometry, column: number): number => (rtl ? -columns.end(column) : columns.start(column));

export const columnAt = ({ columns, rtl }: SheetGeometry, x: number): number => columns.at(rtl ? -x : x);

export function rangeRect(geometry: SheetGeometry, { top, left, bottom, right }: CellRange): Rect {
  const { rows, columns, rtl } = geometry, y = rows.start(top), start = columns.start(left), end = columns.end(right);
  return { x: rtl ? -end : start, y, width: end - start, height: rows.end(bottom) - y };
}

export const cellRect = (geometry: SheetGeometry, row: number, column: number): Rect =>
  rangeRect(geometry, { top: row, left: column, bottom: row, right: column });
