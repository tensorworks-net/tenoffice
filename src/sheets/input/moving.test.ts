import { expect, test } from 'vitest';
import type { Goal } from '../../core/text/edit/input/index.ts';
import { select, type SheetSelection } from '../edit/selection.ts';
import type { SheetHit } from '../layout/hit.ts';
import { windowOf } from '../layout/panes.ts';
import { environment, type SheetInput, workbookOf } from '../layout/testing.ts';
import { moveOn, moveTo, pointTo, selectLines, selectMore } from './moving.ts';

const open = (sheet: SheetInput = {}) => {
  const workbook = workbookOf(sheet), window = windowOf(workbook, 0, { row: 0, column: 0 }, { width: 400, height: 200 }, environment), view = { window, environment };
  const go = (from: string, to: Goal, { extend = false, far = false } = {}) => moveTo(workbook, at(from), { does: 'move', to, extend, ...(far && { reach: 'far' }) }, view);
  return { workbook, view, go };
};
const at = (ranges: string, active?: { row: number; column: number }): SheetSelection => select(0, ranges, active);
const said = ({ ranges, active }: SheetSelection): string => `${ranges} ${active}`;

test('arrows go by cells, or to the end of what is there', () => {
  const { go } = open({ cells: { A1: 1, A2: 2, A3: 3, C1: 4 } });
  expect(said(go('A1', 'down'))).toBe('A2 A2');
  expect(said(go('A1', 'down', { far: true }))).toBe('A3 A3');
  expect(said(go('A1', 'end', { far: true }))).toBe('C3 C3');
  expect(said(go('B7', 'home'))).toBe('A7 A7');
  expect(said(go('A1', 'left'))).toBe('A1 A1');
});

test('a second range, and whole rows and columns, without a pointer', () => {
  const { workbook, view } = open(), begun = at('A1:A2'), go = (from: SheetSelection, extend: boolean) => moveTo(workbook, from, { does: 'move', to: 'right', extend }, view, begun);
  expect(said(go(begun, false))).toBe('A1:A2 B1 B1');
  expect(said(go(go(go(begun, false), false), true))).toBe('A1:A2 C1:D1 C1');
  expect(said(selectLines(workbook, at('B2:C4'), 'rows'))).toBe('A2:XFD4 B2');
  expect(said(selectLines(workbook, at('B2:C4 E1'), 'columns'))).toBe('B1:C1048576 E1:E1048576 B2');
});

test('with Shift the other corner moves and the active cell stays', () => {
  const { go } = open();
  expect(said(go('B2', 'right', { extend: true }))).toBe('B2:C2 B2');
  expect(said(go('B2:C4', 'down', { extend: true }))).toBe('B2:C5 B2');
  expect(said(go('B2:C4', 'left', { extend: true }))).toBe('B2:B4 B2');
});

test('a page is as many rows as are seen, and frozen ones are not where Home goes', () => {
  const { go, view: { window } } = open({ view: { frozenRows: 1, frozenColumns: 1 } }), { top, bottom } = window.panes.at(-1)!.cells;
  expect(said(go('B2', 'pageDown'))).toBe(`B${2 + bottom - top - 1} B${2 + bottom - top - 1}`);
  expect(said(go('D9', 'home', { far: true }))).toBe('B2 B2');
});

test('merged cells are selected as one, and Enter goes around in what is selected', () => {
  const { workbook, view, go } = open({ merges: ['B2:C3'] as never });
  expect(said(go('B1', 'down'))).toBe('B2:C3 B2');
  expect(said(moveOn(workbook, at('B2:C3'), 'row', false, view))).toBe('B4 B4');
  expect(said(moveOn(workbook, at('E1:F2', { row: 1, column: 4 }), 'row', false, view))).toBe('E1:F2 F1');
  expect(said(moveOn(workbook, at('E1:F2'), 'column', true, view))).toBe('E1:F2 F2');
});

test('everything is selected in two steps', () => {
  const { workbook, view } = open({ cells: { B2: 1, C3: 2 } }), once = selectMore(workbook, at('B2'), view);
  expect(said(once)).toBe('B2:C3 B2');
  expect(selectMore(workbook, once, view).active).toBe('B2');
  expect(selectMore(workbook, once, view).ranges).not.toBe('B2:C3');
});

test('the pointer selects cells, columns, and more beside them', () => {
  const { workbook } = open(), cell = (row: number, column: number): SheetHit => ({ type: 'cell', row, column, pane: 'main' });
  expect(said(pointTo(workbook, 0, cell(1, 1))!)).toBe('B2 B2');
  expect(said(pointTo(workbook, 0, cell(0, 0), { from: at('B2') })!)).toBe('A1:B2 B2');
  expect(said(pointTo(workbook, 0, cell(4, 4), { adds: at('B2') })!)).toBe('B2 E5 E5');
  const columns = pointTo(workbook, 0, { type: 'heading', kind: 'columns', index: 3 }, { from: pointTo(workbook, 0, { type: 'heading', kind: 'columns', index: 1 })! })!;
  expect(said(columns)).toBe('B:D B1');
});
