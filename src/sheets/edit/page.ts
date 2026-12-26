// How a sheet is shown in its window and printed, and what may be done in it.
import type { Op } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import type { Patch } from '../../core/text/delta.ts';
import { resolveFormat } from '../format.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import { printAreas, printTitles } from '../layout/print/setup.ts';
import type { PageSetup, Sheet, SheetView, Workbook } from '../model.ts';
import { areaName, areaOf, sameName } from '../refs.ts';
import { joined } from './ranges.ts';
import { stretches, wholeLines, type Lines } from './lines.ts';
import { nothing, selected, type SheetCommand, type SheetSelection } from './selection.ts';

export function setView(workbook: Workbook, selection: SheetSelection, change: Patch<SheetView>): SheetCommand {
  return { ops: setProps(workbook, ['sheets', selected(workbook, selection).index, 'view'], change), selection };
}

// Rows and columns that stay when the others are scrolled. By default those before the active cell; `topLeft` is the
// first cell that is seen then, for the frozen part begins there. 0 and 0 let go of them.
export function freezePanes(
  workbook: Workbook, selection: SheetSelection,
  { rows, columns, topLeft }: { readonly rows?: number; readonly columns?: number; readonly topLeft?: string } = {},
): SheetCommand {
  const { active } = selected(workbook, selection);
  const [frozenRows, frozenColumns] = rows === undefined && columns === undefined ? [active.row, active.column] : [rows ?? 0, columns ?? 0];
  return setView(workbook, selection, {
    frozenRows: frozenRows || null, frozenColumns: frozenColumns || null, split: null, paneTopLeft: null,
    ...(topLeft !== undefined && { topLeft }),
  });
}

// A scale takes the place of fitting to so many pages, for with that it would not count.
export function setPage(workbook: Workbook, selection: SheetSelection, change: Patch<PageSetup>): SheetCommand {
  const now = change.scale === undefined || change.scale === null ? change : { fitWidth: null, fitHeight: null, ...change };
  return { ops: setProps(workbook, ['sheets', selected(workbook, selection).index, 'page'], now), selection };
}

// ---- what is printed ----

const AREA = '_xlnm.Print_Area', TITLES = '_xlnm.Print_Titles';

function setName({ names }: Workbook, sheet: Sheet, name: string, areas: readonly CellRange[]): Op[] {
  const at = names.findIndex((one) => one.sheet === sheet.id && sameName(one.name.replace(/^_xlnm\./i, ''), name.slice(6)));
  const formula = areas.map((area) => areaName(areaOf(area, true, { sheet: sheet.name }))).join(',');
  if (!areas.length) return at < 0 ? [] : [{ path: ['names'], at, remove: 1, insert: [] }];
  if (at < 0) return [{ path: ['names'], at: names.length, remove: 0, insert: [{ name, sheet: sheet.id, formula }] }];
  return names[at]!.formula === formula ? [] : [{ path: ['names', at, 'formula'], set: formula }];
}

// Only what is selected is printed, with `add` besides what was before; `null` prints all of the sheet again.
export function setPrintArea(workbook: Workbook, selection: SheetSelection, how: 'set' | 'add' | null = 'set'): SheetCommand {
  const { sheet, ranges } = selected(workbook, selection);
  return {
    ops: setName(workbook, sheet, AREA, how === null ? [] : how === 'add' ? joined([...printAreas(workbook, sheet), ...ranges]) : ranges),
    selection,
  };
}

// Rows and columns that are on every page. What is not said stays; null takes it away.
export function setPrintTitles(
  workbook: Workbook, selection: SheetSelection, titles: { readonly rows?: Lines | null; readonly columns?: Lines | null },
): SheetCommand {
  const { sheet } = selected(workbook, selection), { rows, columns } = { ...printTitles(workbook, sheet), ...titles };
  const areas = [...(columns ? [wholeLines('columns', ...columns)] : []), ...(rows ? [wholeLines('rows', ...rows)] : [])];
  return { ops: setName(workbook, sheet, TITLES, areas), selection };
}

// A new page begins at the row and at the column of the active cell, or no longer if it did at all of these.
export function togglePageBreak(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { sheet: { page = {} }, active, ranges: [range] } = selected(workbook, selection), { rowBreaks = [], columnBreaks = [] } = page;
  const isRows = range!.left === 0 && range!.right === MAX_COLUMNS - 1, column = isRows ? 0 : active.column;
  const isColumns = range!.top === 0 && range!.bottom === MAX_ROWS - 1, row = isColumns ? 0 : active.row;
  if (!row && !column) return nothing(selection);
  const isThere = (!row || rowBreaks.includes(row)) && (!column || columnBreaks.includes(column));
  const next = (breaks: readonly number[], at: number): readonly number[] | null => {
    const left = !at ? breaks : isThere ? breaks.filter((one) => one !== at) : [...new Set([...breaks, at])].sort((a, b) => a - b);
    return left.length ? left : null;
  };
  return setPage(workbook, selection, { rowBreaks: next(rowBreaks, row), columnBreaks: next(columnBreaks, column) });
}

export const clearPageBreaks = (workbook: Workbook, selection: SheetSelection): SheetCommand =>
  setPage(workbook, selection, { rowBreaks: null, columnBreaks: null });

// ---- protection ----

// `allowed`: 'formatCells', 'sort'…: what can still be done. null takes the protection away. Passwords are not checked.
export function protectSheet(workbook: Workbook, selection: SheetSelection, allowed: readonly string[] | null): SheetCommand {
  return {
    ops: [{ path: ['sheets', selected(workbook, selection).index, 'protection'], set: allowed ? { allowed } : undefined }],
    selection,
  };
}

// Whether the contents of the selected cells may be changed. Commands do not ask; an application does before it calls them.
export function isEditable(workbook: Workbook, selection: SheetSelection): boolean {
  const { sheet, ranges } = selected(workbook, selection), { grid } = sheet;
  if (!sheet.protection) return true;
  const isOpen = (format: Parameters<typeof resolveFormat>[1]): boolean => resolveFormat(workbook, format).locked === false;
  return ranges.every((range) => {
    for (const { info: across } of stretches(grid, 'rows', [range.top, range.bottom])) {
      for (const { info: down } of stretches(grid, 'columns', [range.left, range.right])) {
        if (!isOpen(across.format ?? down.format) && !isCovered(grid, range)) return false;
      }
    }
    for (const [, , { format }] of grid.cells(range)) if (!isOpen(format)) return false;
    return true;
  });
}

// Every place has a cell of its own, so what rows and columns say does not count.
function isCovered(grid: Sheet['grid'], { top, left, bottom, right }: CellRange): boolean {
  let missing = (bottom - top + 1) * (right - left + 1);
  if (missing > 100_000) return false;
  for (const _ of grid.cells({ top, left, bottom, right })) missing--;
  return missing === 0;
}
