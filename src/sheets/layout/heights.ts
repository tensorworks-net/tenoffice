// How high rows are whose height follows their text. Measured when they come into sight, and again whenever they are
// painted, for that costs little: what was measured before is remembered with the text.
import type { Cell, CellFormat, RowInfo, Sheet, Workbook } from '../model.ts';
import { formatOf } from '../format.ts';
import { type CellRange, MAX_COLUMNS } from '../grid.ts';
import { cut } from '../stretches.ts';
import type { Axis } from './axis.ts';
import type { SheetEnvironment } from './environment.ts';
import { columnLines, isAutomatic, type HeightRule, heightRule, rangeRect, type SheetGeometry, widthIfShown } from './geometry.ts';
import { measuredHeight, neededHeight, neededWidth } from './place.ts';
import { type Looks, looksOf } from './look.ts';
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
  const { normal: { height: measured }, fonts, rules, of, resolved } = looks;
  const { rowHeight, custom } = sheet.defaults ?? {};
  // A height that somebody chose for all rows is none that a line takes.
  const { family } = normalFont(workbook), usual = custom ? measured : rowHeight ?? measured;
  // An OpenDocument can be formatted up to the last column that the program had which wrote it.
  const last = sheet.grid.columnInfos.at(-1), end = last ? last.at + last.count : 0;
  const absent = WIDTHS.has(end) ? end - 1 : Math.max(end, (sheet.grid.used?.right ?? 0) + 1);
  const columns = rules.measuresAgain === 'elsewhere' ? columnLines(sheet.grid.columnInfos, looks) : [];
  const usualAt = (row: number, present = true): number => {
    if (rules.measuresAgain === 'always') return rules.empty(of(resolved(formatOf(sheet, row, absent))).text.size);
    if (!present) return least ?? usual;
    const own = sheet.grid.row(row)?.format;
    if (own && least !== undefined) return of(resolved(own)).line.height;
    const height = least === undefined ? usual : Math.min(least, measured);
    // Excel counts a column's letters only where a row is present and neither the row nor a cell overrides them.
    for (const { at, count, line } of columns) {
      if (line <= height) break;
      for (let i = at; i < at + count; i++) if (!sheet.grid.cell(row, i)) return line;
    }
    return height;
  };
  return {
    usualAt,
    line: !again && measured < NEAR * usual && fonts.resolve(family) !== family ? measured : 0,
  };
}

// The width that a cell has for its text if that counts for the height of its row. Merged cells never do in Excel, and in an
// OpenDocument those of a single row do. Those in hidden columns do in Excel, as if one saw them.
function widthForText(sheet: Sheet, row: number, column: number, geometry: SheetGeometry, { rules: { measuresAgain } }: Looks): number {
  const merge = mergeAt(sheet, row, column);
  if (!merge) return geometry.columns.size(column) || (measuresAgain === 'always' ? 0 : widthIfShown(sheet, column, geometry.digit));
  return measuresAgain === 'always' && merge.top === merge.bottom && merge.left === column ? rangeRect(geometry, merge).width : 0;
}

// The cells of an area that have a say in the heights of its rows. In a sheet that is formatted up to its last column nearly all have none,
// and rows are measured again in every frame while one scrolls: there one empty cell of each format does for all of its row.
const WIDE = 256, TALL = 256;              // columns, rows
type CountedCell = readonly [row: number, column: number, cell: Cell];
const countIn = memoize((_: Sheet) => new Map<number, readonly CountedCell[]>());
function* distinctCells(sheet: Sheet, area: CellRange, rows: Axis): Generator<CountedCell> {
  const formats = new Set<CellFormat | undefined>();
  let current = -1, hidden = false;
  for (const entry of sheet.grid.cells(area)) {
    const [row, column, { value, formula, format }] = entry;
    if (current !== row) {
      current = row;
      hidden = !rows.size(row);
      formats.clear();
    }
    if (hidden) continue;
    if (value === undefined && formula === undefined) {
      if (formats.has(format)) continue;
      if (!mergeAt(sheet, row, column)) formats.add(format);
    }
    yield entry;
  }
}
function* cellsThatCount(sheet: Sheet, area: CellRange, rows: Axis): Generator<CountedCell> {
  if (area.right - area.left < WIDE) return yield* sheet.grid.cells(area);
  // A print range can reach the last row. Walk the stored cells instead of
  // looking up (and caching) a million empty rows between them.
  if (area.bottom - area.top >= TALL) return yield* distinctCells(sheet, area, rows);
  const known = countIn(sheet);
  for (let row = rows.visible(area.top); row !== undefined && row <= area.bottom; row = rows.visible(row + 1)) {
    let found = known.get(row);
    if (!found) {
      found = [...distinctCells(sheet, { ...area, top: row, bottom: row }, rows)];
      known.set(row, found);
    }
    yield* found;
  }
}

// Excel goes by what the row says, not by the borders that its cells have.
const forBorders = ({ thickTop, thickBottom }: RowInfo = {}): number => ((thickTop ? 1 : 0) + (thickBottom ? 1 : 0)) * PIXEL;

// Excel measures all rows again when it opens a file that nobody set by hand. We believe the file, which mostly comes from Excel itself,
// but where it cannot be right: one line for a text that takes several. If the columns themselves set the height,
// a text in smaller letters can take an extra line even in a row that has several already.
const TWO_LINES = 1.5;
function minimumHeight({ grid, defaults }: Sheet, row: number, { normal, rules }: Looks, rule: HeightRule): { height: number; measured?: boolean } | undefined {
  const { height, custom, hidden } = grid.row(row) ?? {};
  if (rules.measuresAgain !== 'elsewhere' || custom || hidden || height === undefined || rule.holds) return undefined;
  if (rule.usual !== undefined && rule.usual !== normal.height) return { height };
  // In particular an optimal row from an OpenDocument can be a quarter of a pixel short of the usual one.
  if (Math.abs(height - (defaults?.rowHeight ?? normal.height)) <= PIXEL / 4) return { height };
  return height > TWO_LINES * normal.height ? { height, measured: true } : undefined;
}
function mayNeedMore({ value, format }: Cell, looks: Looks): boolean {
  if (typeof value !== 'string' || !value) return false;
  const align = looks.resolved(format).align;
  return !!align?.rotation || (value.length > 10 && align?.wrap === true);
}

function settled(sheet: Sheet, info: RowInfo | undefined, height: number, automatic: boolean, looks: Looks): number {
  const inFile = info?.height ?? sheet.defaults?.rowHeight ?? height, needed = height + (automatic ? forBorders(info) : 0);
  return Math.min(MOST_HEIGHT, looks.rules.settled(needed, inFile));
}

// Sets the heights of the rows from `top` to `bottom`, and says whether anything moved.
export function measureRows(
  workbook: Workbook, index: number, geometry: SheetGeometry, top: number, bottom: number, environment: SheetEnvironment,
  measured?: (row: number, height: number) => void,
): boolean {
  const sheet = workbook.sheets[index]!, { used } = sheet.grid, rule = heightRule(workbook, sheet, environment.fonts), { again } = rule;
  if (!geometry.rows.total) return false;
  let changed = false;
  if (!used) {
    // Even in an empty sheet a row that the file names can take its height from a column. Measure each stretch once.
    if (!again || !sheet.grid.rowInfos.length) return false;
    const looks = looksOf(workbook, environment.fonts, environment.paper), { usualAt } = usualHeights(workbook, sheet, rule, looks);
    for (const { at, count, info } of cut(sheet.grid.rowInfos, top, bottom + 1)) {
      if (!isAutomatic(sheet, at, rule)) continue;
      const height = settled(sheet, info, usualAt(at), true, looks);
      for (let row = at; row < at + count; row++) {
        if (geometry.rows.resize(row, height)) changed = true;
        measured?.(row, height);
      }
    }
    return changed;
  }
  // Rows without cells are only of interest if every row is measured.
  const first = again ? top : Math.max(top, used.top), last = again ? bottom : Math.min(bottom, used.bottom);
  if (first > last) return false;
  const area = { top: first, left: used.left, bottom: last, right: used.right };
  const view = viewOf(workbook, index, area, environment), { looks } = view, { usualAt, line } = usualHeights(workbook, sheet, rule, looks);
  const heights = new Map<number, number>();
  const begin = (row: number, present = true): boolean => {
    const automatic = isAutomatic(sheet, row, rule);
    if (automatic) heights.set(row, usualAt(row, present));
    return automatic;
  };
  let row = -1, automatic = false, minimum: ReturnType<typeof minimumHeight>;
  for (const [at, column, cell] of cellsThatCount(sheet, area, geometry.rows)) {
    if (at !== row) {
      [row, automatic] = [at, begin(at)];
      minimum = automatic ? undefined : minimumHeight(sheet, row, looks, rule);
      if (minimum) heights.set(row, minimum.height);
    }
    const width = automatic || (minimum && mayNeedMore(cell, looks)) ? widthForText(sheet, row, column, geometry, looks) : 0;
    if (width === 0) continue;
    const height = heights.get(row)!, visible = view.at(row, column);
    const needed = minimum?.measured ? measuredHeight(visible, width, looks) : neededHeight(visible, width, looks, view.options, height);
    if (needed > line && needed > height * (automatic || again || minimum?.measured ? 1 : TWO_LINES)) heights.set(row, needed);
  }
  // Of the rows without cells, those that are not in the file keep the height that somebody chose for all.
  if (again) {
    const { rows } = geometry;
    if (last - first >= TALL && rule.usual !== undefined && rule.usual <= MOST_HEIGHT) {
      // Rows missing from an Excel file already have the usual height. A row
      // whose contents were just deleted can still have its previous height.
      for (const { at, count, info } of cut(sheet.grid.rowInfos, first, last + 1)) {
        if (info.hidden) continue;
        for (let row = at; row < at + count; row++) if (!heights.has(row)) begin(row);
      }
      if (!sheet.defaults?.custom) for (const [row] of rows.resized(first, last))
        if (!heights.has(row) && !sheet.grid.row(row)) begin(row, false);
    } else {
      for (let row = rows.visible(first); row !== undefined && row <= last; row = rows.visible(row + 1)) {
        if (heights.has(row)) continue;
        const present = !!sheet.grid.row(row);
        if (present || !sheet.defaults?.custom) begin(row, present);
      }
    }
  }
  for (const [row, height] of heights) {
    const size = settled(sheet, sheet.grid.row(row), height, isAutomatic(sheet, row, rule), looks);
    if (geometry.rows.resize(row, size)) changed = true;
    measured?.(row, size);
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
