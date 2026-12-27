// How high rows and how wide columns are, and hiding them.
import type { Fonts } from '../../core/fonts/fonts.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { geometryOf } from '../layout/geometry.ts';
import { fittingHeight, fittingWidth } from '../layout/heights.ts';
import type { Workbook } from '../model.ts';
import { changeLines, infoAt, limitOf, linesIn, seenAs, wholeLines, type Axis, type Lines } from './lines.ts';
import { heightOf, selected, widthOf, type EditContext, type SheetCommand, type SheetSelection } from './selection.ts';
import { seen, visible } from './visible.ts';

const MOST = { rows: 409.5, columns: 255 };

// Rows in points, columns in characters of the default font. 0 hides them.
export function setSize(workbook: Workbook, selection: SheetSelection, axis: Axis, size: number): SheetCommand {
  const { index, sheet, ranges } = (axis === 'rows' ? seen : selected)(workbook, selection), key = axis === 'rows' ? 'height' : 'width';
  const now = Math.min(MOST[axis], Math.max(0, size));
  return {
    ops: changeLines(
      index, sheet.grid, axis, linesIn(axis, ranges),
      () => (now === 0 ? { hidden: true } : { [key]: now, custom: true, hidden: null, ...(axis === 'columns' && { bestFit: null }) }),
    ),
    selection,
  };
}

// As large as the contents need: a double click on the edge of a heading. If only some cells of a column are selected,
// only they count. Rows are then on their own again and follow what is typed.
export function autofit(
  workbook: Workbook, selection: SheetSelection, axis: Axis,
  { fonts, calculation, locale, now }: EditContext & { readonly fonts: Fonts },
): SheetCommand {
  const { index, sheet, ranges } = (axis === 'rows' ? seen : selected)(workbook, selection), { grid } = sheet;
  const geometry = geometryOf(workbook, sheet, fonts);
  const environment = { fonts, ...(calculation && { cells: calculation }), ...(locale && { locale }), ...(now && { now }) };
  if (axis === 'rows') {
    // What was measured is written down, so that others see the same without measuring.
    const heights = new Map<Lines, number | null>();
    for (const [top, bottom] of linesIn(axis, ranges)) {
      let next = top;
      for (const [row] of grid.cells({ top, bottom, left: 0, right: MAX_COLUMNS - 1 })) { // only rows with something in them: there may be a million others
        if (row < next) continue;
        if (next < row) heights.set([next, row - 1], null);
        const height = fittingHeight(workbook, index, geometry, row, environment);
        heights.set([row, row], height === sheet.defaults?.rowHeight ? null : height);
        next = row + 1;
      }
      if (next <= bottom) heights.set([next, bottom], null);
    }
    const ops = changeLines(index, grid, axis, heights.keys(), (_, of) =>
      ({ height: heights.get(of)!, custom: null, hidden: seenAs(sheet, axis) }));
    return { ops, selection };
  }
  const columns = linesIn(axis, ranges).flatMap(([first, last]) => numbersFrom(first, Math.min(last, grid.used?.right ?? -1)));
  const widths = new Map<Lines, number>();
  for (const column of columns) {
    const own = ranges.filter((range) => column >= range.left && column <= range.right);
    const rows = own.length === 1 && heightOf(own[0]!) < MAX_ROWS && widthOf(own[0]!) < MAX_COLUMNS ? own[0] : undefined;
    const width = fittingWidth(workbook, index, geometry, column, environment, rows);
    if (width !== undefined) widths.set([column, column], width);
  }
  return {
    ops: changeLines(index, grid, axis, widths.keys(), (_, of) => ({ width: widths.get(of)!, custom: true, bestFit: true, hidden: null })),
    selection,
  };
}

const numbersFrom = (first: number, last: number): number[] => Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);

export function hideLines(workbook: Workbook, selection: SheetSelection, axis: Axis): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  return {
    ops: changeLines(index, sheet.grid, axis, linesIn(axis, ranges), () => ({ hidden: true })),
    selection,
  };
}

// Shows what is hidden among the selected lines. If only one is selected, also what is hidden beside it, for then there is
// no other way to get at it.
export function showLines(workbook: Workbook, selection: SheetSelection, axis: Axis): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), { grid, defaults } = sheet, isSeen = seenAs(sheet, axis);
  const isHidden = (at: number): boolean => (infoAt(grid, axis, at) ?? { hidden: isSeen === false }).hidden === true;
  const usual = axis === 'rows' ? defaults?.rowHeight ?? 15 : defaults?.columnWidth ?? 8.43, key = axis === 'rows' ? 'height' : 'width';
  const wider = linesIn(axis, ranges).map(([first, last]) => {
    if (first === last && !isHidden(first)) {
      while (first > 0 && isHidden(first - 1)) first--;
      while (last < limitOf(axis) - 1 && isHidden(last + 1)) last++;
    }
    return wholeLines(axis, first, last);
  });
  const lines = linesIn(axis, wider);
  return {
    ops: changeLines(
      index, grid, axis, axis === 'rows' ? lines.flatMap((part) => visible(sheet, part)) : lines,
      (info) => (info.hidden || info[key] === 0 || isSeen === false ? { hidden: isSeen, ...(info[key] === 0 && { [key]: usual }) } : {}),
    ),
    selection,
  };
}
