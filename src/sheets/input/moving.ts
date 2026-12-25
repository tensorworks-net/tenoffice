// Where keys and the pointer take what is selected in a sheet.
import type { Press } from '../../core/text/edit/input/index.ts';
import { select, selected, type Place, type SheetSelection } from '../edit/selection.ts';
import { type CellRange, WHOLE_SHEET } from '../grid.ts';
import { cellsOf, type SheetEnvironment } from '../layout/environment.ts';
import type { SheetHit } from '../layout/hit.ts';
import { currentRegion, dataEdge, type Direction, type Ground, lastCell, neighbor, nextInSelection, withMerges } from '../layout/navigate.ts';
import type { SheetWindow } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';

// What is seen of a sheet, which the keys go by: hidden rows are skipped, and a page is what is in the window.
export interface SheetView {
  readonly window: SheetWindow;
  readonly environment: SheetEnvironment;
}

const ARROWS: Readonly<Partial<Record<string, Direction>>> = { left: 'left', right: 'right', up: 'up', down: 'down' };
const cell = ({ row, column }: Place): CellRange => ({ top: row, bottom: row, left: column, right: column });
const around = (a: Place, b: Place): CellRange =>
  ({ top: Math.min(a.row, b.row), bottom: Math.max(a.row, b.row), left: Math.min(a.column, b.column), right: Math.max(a.column, b.column) });
const holds = ({ top, bottom, left, right }: CellRange, { row, column }: Place): boolean => row >= top && row <= bottom && column >= left && column <= right;
const isOne = ({ top, bottom, left, right }: CellRange): boolean => top === bottom && left === right;

// The corner of a range that moves while the active cell stays.
const cornerOf = ({ top, bottom, left, right }: CellRange, { row, column }: Place): Place => ({ row: row === top ? bottom : top, column: column === left ? right : left });

// `adds`: what was selected before stays selected too, as with Ctrl and the pointer. Excel does so after Shift+F8.
export function moveTo(
  workbook: Workbook, selection: SheetSelection, { to, reach, extend }: Extract<Press, { readonly does: 'move' }>, { window, environment }: SheetView, adds?: SheetSelection,
): SheetSelection {
  const { index, sheet, ranges, active } = selected(workbook, selection), range = ranges.findLast((one) => holds(one, active)) ?? cell(active);
  const ground: Ground = { sheet, index, geometry: window.geometry, cells: cellsOf(workbook, environment) }, from = extend ? cornerOf(range, active) : active, there = goal(ground, window, from, to, reach !== undefined);
  const next = extend ? select(index, withMerges(sheet, around(active, there)), active) : one(index, sheet, there);
  return adds ? { ...next, ranges: `${adds.ranges} ${next.ranges}` } : next;
}

// A cell, with those it is merged with.
const one = (index: number, sheet: Ground['sheet'], place: Place): SheetSelection => {
  const range = withMerges(sheet, cell(place));
  return select(index, range, isOne(range) ? place : { row: range.top, column: range.left });
};

function goal(ground: Ground, { geometry: { rows, columns }, panes }: SheetWindow, from: Place, to: Extract<Press, { readonly does: 'move' }>['to'], far: boolean): Place {
  const { sheet } = ground, direction = ARROWS[to], { frozenRows = 0, frozenColumns = 0, split } = sheet.view ?? {}, first = split ? { row: 0, column: 0 } : { row: frozenRows, column: frozenColumns };
  if (direction) return (far ? dataEdge : neighbor)(ground, from, direction);
  if (to === 'home') return { row: far ? first.row : from.row, column: columns.visible(first.column) ?? from.column };
  if (to === 'end') return far ? lastCell(sheet) : { row: from.row, column: Math.max(from.column, lastCell(sheet).column) };
  const { top, bottom } = panes.at(-1)!.cells, step = Math.max(1, bottom - top - 1) * (to === 'pageDown' ? 1 : -1), row = Math.min(rows.count - 1, Math.max(0, from.row + step));
  return { row: rows.visible(row, Math.sign(step) as 1 | -1) ?? from.row, column: from.column };
}

// After Enter and Tab: the next cell, around in what is selected if that is several.
export function moveOn(workbook: Workbook, selection: SheetSelection, by: 'row' | 'column', back: boolean, { window: { geometry } }: Pick<SheetView, 'window'>): SheetSelection {
  const { index, sheet, ranges, active } = selected(workbook, selection), direction = by === 'row' ? (back ? 'up' : 'down') : back !== geometry.rtl ? 'left' : 'right';
  if (ranges.length === 1 && isOne(ranges[0]!) || (ranges.length === 1 && same(ranges[0]!, withMerges(sheet, cell(active))))) return one(index, sheet, neighbor({ sheet, geometry }, active, direction));
  return { ...selection, active: select(index, cell(nextInSelection({ sheet, geometry }, ranges, active, by === 'column', back))).active };
}
const same = (a: CellRange, b: CellRange): boolean => a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right;

// The whole rows or columns of what is selected, as Shift and Ctrl with the space bar do, and a press on their headings.
export const selectLines = (workbook: Workbook, selection: SheetSelection, axis: 'rows' | 'columns'): SheetSelection => {
  const { index, ranges, active } = selected(workbook, selection);
  return select(index, ranges.map((range) => ({ ...range, ...(axis === 'rows' ? { left: 0, right: LAST_COLUMN } : { top: 0, bottom: LAST_ROW }) })), active);
};

// Ctrl+A: what hangs together around the active cell, and then everything.
export function selectMore(workbook: Workbook, selection: SheetSelection, { environment }: Pick<SheetView, 'environment'>): SheetSelection {
  const { index, sheet, ranges, active } = selected(workbook, selection), region = currentRegion({ sheet, index, cells: cellsOf(workbook, environment) }, active);
  return select(index, isOne(region) || (ranges.length === 1 && same(ranges[0]!, region)) ? WHOLE_SHEET : region, active);
}

// What a press of the button selects: a cell, a row or column by its heading, or everything. `from`: goes on from there, as
// dragging does and Shift. `adds`: beside what is selected, with Ctrl. Undefined for other things there may be.
export function pointTo(workbook: Workbook, index: number, hit: SheetHit, { from, adds }: { readonly from?: SheetSelection; readonly adds?: SheetSelection } = {}): SheetSelection | undefined {
  const sheet = workbook.sheets[index]!, area = areaOf(hit);
  if (!area) return undefined;
  const others = adds ? selected(workbook, adds).ranges : [];
  if (!from) return select(index, [...others, withMerges(sheet, area)], { row: area.top, column: area.left });
  const { ranges, active } = selected(workbook, from), begun = areaIn(ranges, active, hit), union: CellRange = {
    top: Math.min(begun.top, area.top), bottom: Math.max(begun.bottom, area.bottom), left: Math.min(begun.left, area.left), right: Math.max(begun.right, area.right),
  };
  return select(index, [...others, withMerges(sheet, union)], active);
}
const { right: LAST_COLUMN, bottom: LAST_ROW } = WHOLE_SHEET;
const areaIn = (ranges: readonly CellRange[], active: Place, { type }: SheetHit): CellRange => (type === 'heading' ? ranges.findLast((range) => holds(range, active)) ?? cell(active) : cell(active));
const areaOf = (hit: SheetHit): CellRange | undefined => (hit.type === 'cell' || hit.type === 'checkbox' || hit.type === 'filter' ? cell(hit) : hit.type === 'corner' ? WHOLE_SHEET
  : hit.type !== 'heading' ? undefined
  : hit.kind === 'rows' ? { top: hit.index, bottom: hit.index, left: 0, right: LAST_COLUMN } : { top: 0, bottom: LAST_ROW, left: hit.index, right: hit.index });
