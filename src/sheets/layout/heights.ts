// How high rows are whose height follows their text. Measured when they come into sight, and again whenever they are
// painted, for that costs little: what was measured before is remembered with the text.
import type { Cell, CellFormat, ColumnInfo, RowInfo, Sheet, Workbook } from '../model.ts';
import { formatOf } from '../format.ts';
import { type CellRange, type Grid, MAX_COLUMNS } from '../grid.ts';
import type { Stretches } from '../stretches.ts';
import type { SheetEnvironment } from './environment.ts';
import { isAutomatic, type HeightRule, heightRule, rangeRect, type SheetGeometry, widthIfShown } from './geometry.ts';
import { neededHeight, neededWidth } from './place.ts';
import type { Looks } from './look.ts';
import { memoize } from './memo.ts';
import { mergeAt } from './merges.ts';
import { viewOf } from './view.ts';
import { snap } from './frame.ts';
import { normalFont, PIXEL, pointsToWidth } from './sizes.ts';

const MOST_HEIGHT = 409.5;                 // points, of a row
const NEAR = 1.25;
const WIDTHS: ReadonlySet<number> = new Set([256, 1024, MAX_COLUMNS]); // the columns that a sheet has in one program or another

// Rows are as high as a sheet says, and Excel has it say what a line of the default font takes. If that font is not here, this
// is more to be trusted than the measures of the one that stands in for it, unless the two have nothing to do with each
// other: other programs write the same height whatever the font is. What needs no more than `line` has the `usual` height.
function usualHeights(workbook: Workbook, sheet: Sheet, { again, usual: least }: HeightRule, looks: Looks) {
  const { normal: { height: measured }, fonts, rules, of, resolved } = looks, { rowHeight, custom } = sheet.defaults ?? {};
  // A height that somebody chose for all rows is none that a line takes.
  const { family } = normalFont(workbook), usual = custom ? measured : rowHeight ?? measured;
  // In an OpenDocument the cells count that are not there. Its columns may be formatted up to the last one that the program
  // had which wrote it; otherwise the rest has the usual format.
  const last = sheet.grid.columnInfos.at(-1), end = last ? last.at + last.count : 0;
  const absent = WIDTHS.has(end) ? end - 1 : Math.max(end, (sheet.grid.used?.right ?? 0) + 1);
  const high = columnHeights(sheet.grid.columnInfos, looks).filter(({ height }) => height > (least ?? usual));
  // In Excel these cells count too, in columns that are hidden as well, but only in rows that the file has.
  const lackingIn = (row: number): number => {
    const { grid } = sheet, own = grid.row(row), height = least ?? usual;
    if (own?.format) return Math.max(least === undefined ? usual : 0, of(resolved(own.format)).line.height); // a lower one, too
    if (!high.length || !(own || hasCells(grid, row))) return height;
    return high.find(({ at, count }) => count > WIDE || Array.from({ length: count }, (_, i) => at + i).some((column) => !grid.cell(row, column)))?.height ?? height;
  };
  return {
    usualAt: (row: number): number => (rules.measuresAgain === 'always' ? rules.empty(of(resolved(formatOf(sheet, row, absent))).text.size) : lackingIn(row)),
    line: !again && measured < NEAR * usual && fonts.resolve(family) !== family ? measured : 0,
  };
}

// How high a line is in the letters of columns that have some of their own, the highest first.
const columnHeights = memoize((infos: Stretches<ColumnInfo>, { of, resolved }: Looks) =>
  infos.flatMap(({ at, count, info: { format } }) => (format ? [{ at, count, height: of(resolved(format)).line.height }] : [])).sort((a, b) => b.height - a.height));
const hasCells = (grid: Grid, row: number): boolean => !grid.cells({ top: row, left: 0, bottom: row, right: MAX_COLUMNS - 1 })[Symbol.iterator]().next().done;

// The width that a cell has for its text if that counts for the height of its row. Merged cells never do in Excel, and in an
// OpenDocument those of a single row do. Those in hidden columns do in Excel, as if one saw them.
function widthForText(sheet: Sheet, row: number, column: number, geometry: SheetGeometry, { rules: { measuresAgain } }: Looks): number {
  const merge = mergeAt(sheet, row, column);
  if (!merge) return geometry.columns.size(column) || (measuresAgain === 'always' ? 0 : widthIfShown(sheet, column, geometry.digit));
  return measuresAgain === 'always' && merge.top === merge.bottom && merge.left === column ? rangeRect(geometry, merge).width : 0;
}

// The cells of an area that have a say in the heights of its rows. In a sheet that is formatted up to its last column nearly all have none,
// and rows are measured again in every frame while one scrolls: there one empty cell of each format does for all of its row.
const WIDE = 256;                          // columns
const countIn = memoize((_: Sheet) => new Map<number, readonly (readonly [row: number, column: number])[]>());
function* cellsThatCount(sheet: Sheet, area: CellRange): Generator<readonly [row: number, column: number, cell?: Cell]> {
  if (area.right - area.left < WIDE) return yield* sheet.grid.cells(area);
  const known = countIn(sheet);
  for (let row = area.top; row <= area.bottom; row++) {
    let found = known.get(row);
    if (!found) {
      const cells: (readonly [number, number])[] = [], formats = new Set<CellFormat | undefined>();
      for (const [, column, { value, formula, format }] of sheet.grid.cells({ ...area, top: row, bottom: row })) {
        if (value === undefined && formula === undefined) {
          if (formats.has(format)) continue;
          if (!mergeAt(sheet, row, column)) formats.add(format);
        }
        cells.push([row, column]);
      }
      known.set(row, (found = cells));
    }
    yield* found;
  }
}

// Excel goes by what the row says, not by the borders that its cells have.
const forBorders = ({ thickTop, thickBottom }: RowInfo = {}): number => ((thickTop ? 1 : 0) + (thickBottom ? 1 : 0)) * PIXEL;

// Excel measures all rows again when it opens a file that nobody set by hand. We believe the file, which mostly comes from Excel itself,
// but where it cannot be right: one line for a text that takes several.
const TWO_LINES = 1.5;
function hasOneLine({ grid, defaults }: Sheet, row: number, { normal, rules }: Looks): boolean {
  const { height, custom, hidden } = grid.row(row) ?? {};
  return rules.measuresAgain === 'elsewhere' && !custom && !hidden && height !== undefined && Math.abs(height - (defaults?.rowHeight ?? normal.height)) < 0.1;
}
const mayNeedMore = (cell: Cell | undefined, looks: Looks): boolean =>
  typeof cell?.value === 'string' && cell.value.length > 10 && looks.resolved(cell.format).align?.wrap === true;

// Sets the heights of the rows from `top` to `bottom`, and says whether anything moved.
export function measureRows(
  workbook: Workbook, index: number, geometry: SheetGeometry, top: number, bottom: number, environment: SheetEnvironment,
): boolean {
  const sheet = workbook.sheets[index]!, { used } = sheet.grid, rule = heightRule(workbook, sheet, environment.fonts), { again } = rule;
  if (!used) return false;
  // Rows without cells are only of interest if every row is measured.
  const first = again ? top : Math.max(top, used.top), last = again ? bottom : Math.min(bottom, used.bottom);
  if (first > last) return false;
  const area = { top: first, left: used.left, bottom: last, right: used.right };
  const view = viewOf(workbook, index, area, environment), { looks } = view, { usualAt, line } = usualHeights(workbook, sheet, rule, looks);
  const heights = new Map<number, number>();
  const begin = (row: number): boolean => {
    const automatic = isAutomatic(sheet, row, rule);
    if (automatic) heights.set(row, usualAt(row));
    return automatic;
  };
  // Rows that are not in the file keep the height that somebody chose for all.
  if (again) for (let row = first; row <= last; row++) if (!sheet.defaults?.custom || sheet.grid.row(row)) begin(row);
  let row = -1, automatic = false, isOneLine = false;
  for (const [at, column, cell] of cellsThatCount(sheet, area)) {
    if (at !== row) {
      [row, automatic] = [at, heights.has(at) || begin(at)];
      isOneLine = !automatic && hasOneLine(sheet, row, looks);
      if (isOneLine) heights.set(row, sheet.grid.row(row)!.height!);
    }
    const width = automatic || (isOneLine && mayNeedMore(cell, looks)) ? widthForText(sheet, row, column, geometry, looks) : 0;
    if (width === 0) continue;
    const height = heights.get(row)!, needed = neededHeight(view.at(row, column), width, looks, view.options, height);
    if (needed > line && needed > height * (automatic ? 1 : TWO_LINES)) heights.set(row, needed);
  }
  let changed = false;
  for (const [row, height] of heights) {
    const info = sheet.grid.row(row), inFile = info?.height ?? sheet.defaults?.rowHeight ?? height, needed = height + (isAutomatic(sheet, row, rule) ? forBorders(info) : 0);
    if (geometry.rows.resize(row, Math.min(MOST_HEIGHT, looks.rules.settled(needed, inFile)))) changed = true;
  }
  return changed;
}

// The height that rows would get from their text, whatever they have now: "AutoFit Row Height".
export function fittingHeight(workbook: Workbook, index: number, geometry: SheetGeometry, row: number, environment: SheetEnvironment): number {
  const sheet = workbook.sheets[index]!, { grid: { used } } = sheet;
  const area: CellRange = { top: row, left: used?.left ?? 0, bottom: row, right: used?.right ?? 0 };
  const view = viewOf(workbook, index, area, environment);
  const { usualAt, line } = usualHeights(workbook, sheet, heightRule(workbook, sheet, environment.fonts), view.looks);
  let height = usualAt(row);
  for (const [, column] of sheet.grid.cells(area)) {
    const width = widthForText(sheet, row, column, geometry, view.looks);
    if (width === 0) continue;
    const needed = neededHeight(view.at(row, column), width, view.looks, view.options);
    if (needed > line) height = Math.max(height, needed);
  }
  return Math.min(MOST_HEIGHT, height + forBorders(sheet.grid.row(row)));
}

// The width, as files have it, that a column needs for its text: "AutoFit Column Width". Undefined: there is none.
export function fittingWidth(
  workbook: Workbook, index: number, geometry: SheetGeometry, column: number, environment: SheetEnvironment, rows?: Pick<CellRange, 'top' | 'bottom'>,
): number | undefined {
  const sheet = workbook.sheets[index]!, { used } = sheet.grid;
  if (!used) return undefined;
  const area: CellRange = { top: Math.max(used.top, rows?.top ?? 0), left: column, bottom: Math.min(used.bottom, rows?.bottom ?? Infinity), right: column };
  if (area.top > area.bottom) return undefined;
  const view = viewOf(workbook, index, area, environment);
  let width = 0;
  for (const [row] of sheet.grid.cells(area)) {
    if (geometry.rows.size(row) && !mergeAt(sheet, row, column)) width = Math.max(width, neededWidth(view.at(row, column), view.looks, view.options));
  }
  return width ? pointsToWidth(snap(width + PIXEL / 2, PIXEL), geometry.digit) : undefined;
}
