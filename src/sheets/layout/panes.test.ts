import { expect, test } from 'vitest';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { sheetHit } from './hit.ts';
import { scrollBy, scrollTo, visibleParts, windowOf } from './panes.ts';
import { COLUMN, environment, type SheetInput, workbookOf } from './testing.ts';

const ROW = 12.75;
const open = (sheet: SheetInput, scroll = { row: 0, column: 0 }, zoom = 1) => {
  const workbook = workbookOf(sheet), window = windowOf(workbook, 0, scroll, { width: 400, height: 200, zoom }, environment);
  return { workbook, window, hit: (x: number, y: number, options = {}) => sheetHit(workbook, 0, window, x, y, environment, options) };
};

test('rows before the frozen ones that show are out of reach', () => {
  const book = workbookOf({ view: { frozenRows: 8, topLeft: 'A7' } });
  expect(windowOf(book, 0, { row: 0, column: 0 }, { width: 400, height: 200 }, environment).panes.map(({ cells: { top, bottom } }) => [top, bottom])[0]).toEqual([6, 7]);
  expect(windowOf(workbookOf({ view: { frozenRows: 1, topLeft: 'A7' } }), 0, { row: 0, column: 0 }, { width: 400, height: 200 }, environment).panes[0]!.cells).toMatchObject({ top: 0, bottom: 0 });
});

test('frozen rows and columns are panes of their own that stay', () => {
  const { window: { panes, headings, cells } } = open({ view: { frozenRows: 1, frozenColumns: 2 } }, { row: 100, column: 10 });
  expect(panes.map(({ name, cells: { top, left } }) => [name, top, left])).toEqual([['corner', 0, 0], ['top', 0, 10], ['left', 100, 0], ['main', 100, 10]]);
  expect(panes[3]!.rect.x).toBeCloseTo(cells.x + 2 * COLUMN);
  expect(panes[3]!.rect.y).toBeCloseTo(headings.height + ROW);
});

test('a range over a frozen edge is seen in parts', () => {
  const { window } = open({ view: { frozenRows: 2 } }, { row: 5, column: 0 });
  const parts = visibleParts(window, { top: 1, left: 0, bottom: 6, right: 0 });
  expect(parts.map(({ pane, rect, edges }) => [pane, rect.height, edges.top, edges.bottom])).toEqual([['top', ROW, true, false], ['main', 2 * ROW, false, true]]);
});

test('what is at a point', () => {
  const { window: { cells }, hit } = open({ cells: { B2: 'x' }, filter: { range: 'B2:B5' } });
  expect(hit(cells.x + COLUMN * 1.2, cells.y + ROW * 1.5)).toMatchObject({ type: 'cell', row: 1, column: 1 });
  expect(hit(cells.x + COLUMN * 2 - 5, cells.y + ROW * 1.5)).toMatchObject({ type: 'filter', row: 1, column: 1 });
  expect(hit(cells.x + COLUMN * 1.5, 3)).toEqual({ type: 'heading', kind: 'columns', index: 1 });
  expect(hit(cells.x + COLUMN * 2 - 1, 3)).toEqual({ type: 'headingEdge', kind: 'columns', index: 1 });
  expect(hit(cells.x + COLUMN * 2 + 1, 3)).toEqual({ type: 'headingEdge', kind: 'columns', index: 1 });
  expect(hit(3, 3)).toEqual({ type: 'corner' });
});

test('when all rows or columns are hidden there is no fill handle and no cell to drag to', () => {
  const base = workbookOf(), sheet = base.sheets[0]!, selection = [{ top: 7, bottom: 7, left: 5, right: 5 }];
  for (const edit of [{ rows: { hidden: true }, at: 0, count: MAX_ROWS }, { columns: { hidden: true }, at: 0, count: MAX_COLUMNS }]) {
    const workbook = { ...base, sheets: [{ ...sheet, grid: sheet.grid.edited(edit) }] };
    const window = windowOf(workbook, 0, { row: 0, column: 0 }, { width: 400, height: 200 }, environment);
    const { x, y } = window.cells;
    expect(visibleParts(window, selection[0]!)).toEqual([]);
    expect(sheetHit(workbook, 0, window, x + ('rows' in edit ? 6 * COLUMN : 0), y + ('rows' in edit ? 0 : 8 * ROW), environment, { selection })).toBeUndefined();
    expect(sheetHit(workbook, 0, window, x + 50, y + 50, environment)).toBeUndefined();
    const kind = 'rows' in edit ? 'rows' : 'columns';
    const heading = (by: number) => sheetHit(workbook, 0, window, kind === 'rows' ? 4 : x + by, kind === 'columns' ? 4 : y + by, environment);
    expect(heading(80)).toBeUndefined();
    expect(heading(1)).toEqual({ type: 'headingEdge', kind, index: 0 });
  }
});

test('hidden columns are pulled out from the far side of the line', () => {
  const { window: { cells }, hit } = open({ columns: { B: { hidden: true } } });
  expect(hit(cells.x + COLUMN - 1, 3)).toMatchObject({ type: 'headingEdge', index: 0 });
  expect(hit(cells.x + COLUMN + 1, 3)).toMatchObject({ type: 'headingEdge', index: 1 });
});

test('the fill handle is at the end of the selection', () => {
  const { window: { cells }, hit } = open({});
  const options = { selection: [{ top: 1, left: 1, bottom: 2, right: 2 }] };
  expect(hit(cells.x + 3 * COLUMN, cells.y + 3 * ROW, options)).toEqual({ type: 'fillHandle' });
  expect(hit(cells.x + 2 * COLUMN, cells.y + 3 * ROW, options)).toEqual({ type: 'selectionEdge' });
});

test('scrolling to a cell moves as little as possible', () => {
  const sheet: SheetInput = {}, scroll = { row: 10, column: 0 }, { workbook, window } = open(sheet, scroll), own = workbook.sheets[0]!;
  expect(scrollTo(window, scroll, own, 12, 1)).toBe(scroll);
  expect(scrollTo(window, scroll, own, 3, 0)).toMatchObject({ row: 3, column: 0 });
  const last = window.panes[0]!.cells.bottom, { row } = scrollTo(window, scroll, own, last + 5, 0);
  expect(row).toBeGreaterThan(10);
  expect(row).toBeLessThan(last);
  expect(scrollBy(window, { row: 0, column: 0 }, own, 0, -50)).toMatchObject({ row: 0, dy: 0 });
  expect(scrollBy(window, { row: 0, column: 0 }, own, 0, 2 * ROW + 3)).toMatchObject({ row: 2, dy: 3 });
});

test('a sheet from right to left begins at the right of its window', () => {
  const { window: { panes: [pane], cells }, hit } = open({ view: { rtl: true } });
  expect(cells.x).toBe(0);
  expect(pane!.cells.left).toBe(0);
  expect(hit(cells.width - 5, 40)).toMatchObject({ type: 'cell', column: 0 });
  expect(hit(cells.width - 5, 3)).toMatchObject({ type: 'heading', index: 0 });
});
