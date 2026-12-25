// How high rows are whose height follows their text. Measured when they come into sight, and again whenever they are
// painted, for that costs little: what was measured before is remembered with the text.
import type { Sheet, Workbook } from '../model.ts';
import type { CellRange } from '../grid.ts';
import type { SheetEnvironment } from './environment.ts';
import { isAutomatic, type SheetGeometry } from './geometry.ts';
import { neededHeight, neededWidth } from './place.ts';
import type { Looks } from './look.ts';
import { mergeAt, viewOf } from './view.ts';
import { snap } from './frame.ts';
import { normalFont, PIXEL, pointsToWidth } from './sizes.ts';

const MOST_HEIGHT = 409.5;                 // points, of a row
const NEAR = 1.25;

// Rows are as high as a sheet says, and Excel has it say what a line of the default font takes. If that font is not here, this
// is more to be trusted than the measures of the one that stands in for it, unless the two have nothing to do with each
// other: other programs write the same height whatever the font is. What needs no more than `line` has the `usual` height.
function usualHeights(workbook: Workbook, { defaults }: Pick<Sheet, 'defaults'>, { normal: { height: measured }, fonts }: Looks): { readonly usual: number; readonly line: number } {
  const usual = defaults?.rowHeight ?? measured, { family } = normalFont(workbook);
  return { usual, line: measured < NEAR * usual && fonts.resolve(family) !== family ? measured : 0 };
}

// Sets the heights of the rows from `top` to `bottom`, and says whether anything moved.
export function measureRows(workbook: Workbook, index: number, geometry: SheetGeometry, top: number, bottom: number, environment: SheetEnvironment): boolean {
  const sheet = workbook.sheets[index]!, { used } = sheet.grid;
  let changed = false;
  if (!used) return changed;
  const first = Math.max(top, used.top), last = Math.min(bottom, used.bottom);
  let row = -1, height = 0, automatic = false;
  const finish = (): void => {
    if (row >= 0 && automatic && geometry.rows.resize(row, Math.min(MOST_HEIGHT, height))) changed = true;
  };
  if (first > last) return changed;
  const area = { top: first, left: used.left, bottom: last, right: used.right }, view = viewOf(workbook, index, area, environment);
  const { usual, line } = usualHeights(workbook, sheet, view.looks);
  for (const [at, column] of sheet.grid.cells(area)) {
    if (at !== row) {
      finish();
      row = at;
      height = usual;
      automatic = isAutomatic(sheet, row);
    }
    if (!automatic) continue;
    const width = geometry.columns.size(column);
    if (width === 0 || mergeAt(sheet, row, column)) continue;
    const needed = neededHeight(view.at(row, column), width, view.looks, view.options, height);
    if (needed > line) height = Math.max(height, needed);
  }
  finish();
  return changed;
}

// The height that rows would get from their text, whatever they have now: "AutoFit Row Height".
export function fittingHeight(workbook: Workbook, index: number, geometry: SheetGeometry, row: number, environment: SheetEnvironment): number {
  const sheet = workbook.sheets[index]!, { grid: { used } } = sheet;
  const area: CellRange = { top: row, left: used?.left ?? 0, bottom: row, right: used?.right ?? 0 };
  const view = viewOf(workbook, index, area, environment);
  const { usual, line } = usualHeights(workbook, sheet, view.looks);
  let height = usual;
  for (const [, column] of sheet.grid.cells(area)) {
    if (geometry.columns.size(column) === 0 || mergeAt(sheet, row, column)) continue;
    const needed = neededHeight(view.at(row, column), geometry.columns.size(column), view.looks, view.options);
    if (needed > line) height = Math.max(height, needed);
  }
  return Math.min(MOST_HEIGHT, height);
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
