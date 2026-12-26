import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { createWorkbook } from '../create.ts';
import { environment } from '../layout/testing.ts';
import { chosenDays } from '../pivots/sliced.ts';
import type { SlicedPivot, Workbook } from '../model.ts';
import { changePivot, createPivot, refreshAllPivots } from '../pivots/edit.ts';
import { parseRange } from '../refs.ts';
import { clear } from './clear.ts';
import { clearFilter, filterColumn } from './filter.ts';
import { enterValue } from './enter.ts';
import { moveCells } from './move.ts';
import { protectSheet } from './page.ts';
import { select } from './selection.ts';
import {
  changeSlicer, connectionsOf, connectSlicer, insertSlicers, insertTimelines, removeSlicers, setSlicer, slicerFields, type SlicerChoice,
} from './slicers.ts';
import { deleteSheets, duplicateSheet } from './sheets.ts';
import { deleteLines, insertLines } from './structure.ts';
import { convertToRange, resizeTable } from './tables.ts';

const ROWS = [
  ['North', 'Tea', '2026-01-10', 10], ['South', 'Tea', '2026-01-20', 20], ['North', 'Coffee', '2026-02-05', 30], ['South', undefined, '2027-02-11', 40],
] as const;
const data = createWorkbook({ sheets: [
  { name: 'Data', rows: [{ table: 'Sales', columns: ['Region', 'Item', 'Date', 'Price'], rows: ROWS.map(([region, item, date, price]) => [region, item, new Date(`${date}T00:00:00`), price]) }] },
  { name: 'Pivot' },
] });
const context = { fonts: environment.fonts };
const pathOf = (sheet: number, item = 0) => ['sheets', sheet, 'drawings', item];
const hiddenRows = ({ sheets }: Workbook): number[] => [...sheets[0]!.grid.rows()].flatMap(([at, count, { hidden }]) => (hidden ? Array.from({ length: count }, (_, i) => at + i + 1) : []));
const chosenIn = (workbook: Workbook, sheet: number, item = 0) => {
  const items = workbook.sheets[sheet]!.drawings![item]!.slicer!.items;
  return items.from === 'pivot' ? items.list.map(({ text, chosen, empty }) => `${chosen ? '+' : '-'}${text}${empty ? ' (none)' : ''}`) : items;
};
const press = (workbook: Workbook, sheet: number, item: number, choice: SlicerChoice): Workbook => applyAll(workbook, setSlicer(workbook, null, pathOf(sheet, item), choice).ops);

// ---- tables ----

const inTable = (names: readonly string[]): Workbook => applyAll(data, insertSlicers(data, select(0, 'A2'), names, context).ops);

test('slicers of a table stand beside it, one for each column', () => {
  expect(slicerFields(data, select(0, 'B2'))).toEqual(['Region', 'Item', 'Date', 'Price'].map((name) => ({ name, isDate: false, isSliced: false })));
  const made = inTable(['Region', 'Item', 'Weather']), [first, second, ...others] = made.sheets[0]!.drawings!;
  expect(others).toEqual([]);
  expect(first).toMatchObject({ drawing: { type: 'object', name: 'Region' }, slicer: { caption: 'Region', items: { from: 'table', table: data.sheets[0]!.tables![0]!.id, column: 0 } } });
  expect(second!.drawing.id).not.toBe(first!.drawing.id);
  expect(slicerFields(made, select(0, 'B2'))!.filter(({ isSliced }) => isSliced).map(({ name }) => name)).toEqual(['Region', 'Item']);
  expect(slicerFields(data, select(1, 'B2'))).toBeUndefined();
});

test('a press on a button filters the table, more with Ctrl and Shift, and what is left of others is all', () => {
  const made = inTable(['Region', 'Item']), north = press(made, 0, 0, { does: 'choose', text: 'North' });
  expect(hiddenRows(north)).toEqual([3, 5]);
  expect(north.sheets[0]!.tables![0]!.filter).toMatchObject({ columns: { 0: { type: 'values', values: ['North'] } } });
  const tea = press(north, 0, 1, { does: 'choose', text: 'Tea' });
  expect(hiddenRows(tea)).toEqual([3, 4, 5]);
  const both = press(tea, 0, 0, { does: 'choose', text: 'South', how: 'also' });
  expect(both.sheets[0]!.tables![0]!.filter!.columns).toEqual({ 1: { type: 'values', values: ['Tea'] } }); // all of them is no filter
  expect(hiddenRows(both)).toEqual([4, 5]);
  const blank = press(both, 0, 1, { does: 'choose', text: '(blank)', how: 'upTo' });
  expect(blank.sheets[0]!.tables![0]!.filter!.columns).toEqual({ 1: { type: 'values', values: ['Tea'], blanks: true } });
  expect(hiddenRows(press(blank, 0, 1, { does: 'clear' }))).toEqual([]);
  // The last one that is let go of lets everything through
  expect(hiddenRows(press(north, 0, 0, { does: 'choose', text: 'North', how: 'also' }))).toEqual([]);
  expect(press(north, 0, 0, { does: 'choose', text: 'East' })).toBe(north);
});

test('a table without buttons for filters stays without', () => {
  const [sheet, ...others] = data.sheets, [{ filter: _, ...table }] = sheet!.tables! as [NonNullable<typeof sheet>['tables'] extends readonly (infer T)[] | undefined ? T : never];
  const plain = { ...data, sheets: [{ ...sheet!, tables: [table] }, ...others] }, made = applyAll(plain, insertSlicers(plain, select(0, 'A2'), ['Region'], context).ops);
  const north = press(made, 0, 0, { does: 'choose', text: 'North' }), none = { type: 'none', hiddenButton: true };
  expect(hiddenRows(north)).toEqual([3, 5]);
  expect(north.sheets[0]!.tables![0]!.filter!.columns).toEqual({ 0: { type: 'values', values: ['North'], hiddenButton: true }, 1: none, 2: none, 3: none });
  expect(press(north, 0, 0, { does: 'clear' }).sheets[0]!.tables![0]!.filter!.columns).toEqual({ 0: none, 1: none, 2: none, 3: none });
});

test('nothing happens on a sheet that is protected, unless filters are allowed there', () => {
  const made = inTable(['Region']), locked = (allowed: string[]): Workbook => applyAll(made, protectSheet(made, select(0, 'A1'), allowed).ops);
  expect(setSlicer(locked([]), null, pathOf(0), { does: 'choose', text: 'North' })).toEqual({ ops: [], selection: null, problem: 'protected' });
  expect(hiddenRows(press(locked(['autoFilter']), 0, 0, { does: 'choose', text: 'North' }))).toEqual([3, 5]);
});

// ---- pivot tables ----

const pivoted = applyAll(data, createPivot(data, select(1, 'A3'), { source: 'Sales', rows: ['Item'], values: ['Price'] }, context).ops);
const second = applyAll(pivoted, createPivot(pivoted, select(1, 'F3'), { source: 'Sales', rows: ['Region'], values: ['Price'] }, context).ops);
const cellsIn = ({ sheets }: Workbook, column: number): unknown[] => [...sheets[1]!.grid.cells({ top: 2, bottom: 20, left: column, right: column + 1 })].map(([, , { value }]) => value);
const inPivot = (workbook: Workbook, names: readonly string[]): Workbook => applyAll(workbook, insertSlicers(workbook, select(1, 'A4'), names, context).ops);

test('slicers of a pivot table list the items of a field, whether it is shown or not, and filter it', () => {
  const made = inPivot(pivoted, ['Region', 'Item']);
  expect([chosenIn(made, 1, 0), chosenIn(made, 1, 1)]).toEqual([['+North', '+South'], ['+Coffee', '+Tea', '+(blank)']]);
  expect(cellsIn(made, 0)).toEqual(cellsIn(pivoted, 0));
  const north = press(made, 1, 0, { does: 'choose', text: 'North' });
  expect(cellsIn(north, 0)).toEqual(['Row Labels', 'Sum of Price', 'Coffee', 30, 'Tea', 10, 'Grand Total', 40]);
  expect([chosenIn(north, 1, 0), chosenIn(north, 1, 1)]).toEqual([['+North', '-South'], ['+Coffee', '+Tea', '+(blank) (none)']]);
  const tea = press(north, 1, 1, { does: 'choose', text: 'Tea' });
  expect(cellsIn(tea, 0)).toEqual(['Row Labels', 'Sum of Price', 'Tea', 10, 'Grand Total', 10]);
  expect(cellsIn(press(press(tea, 1, 0, { does: 'clear' }), 1, 1, { does: 'clear' }), 0)).toEqual(cellsIn(pivoted, 0));
});

test('new data is on the buttons after a refresh', () => {
  const made = press(inPivot(pivoted, ['Item']), 1, 0, { does: 'choose', text: 'Tea' }), changed = applyAll(made, enterValue(made, select(0, 'B4'), 'Cocoa').ops);
  expect(chosenIn(applyAll(changed, refreshAllPivots(changed, select(0, 'A1'), context).ops), 1)).toEqual(['+Cocoa', '-Coffee (none)', '+Tea', '-(blank)']);
});

test('a field stays filtered without its slicer only where the table shows it', () => {
  const made = press(inPivot(pivoted, ['Region', 'Item']), 1, 0, { does: 'choose', text: 'North' }), tea = press(made, 1, 1, { does: 'choose', text: 'Tea' });
  const gone = applyAll(tea, removeSlicers(tea, 1, { drawings: [{ path: [...pathOf(1, 0), 'drawing'] }, { path: [...pathOf(1, 1), 'drawing'] }] }, context).ops);
  expect(gone.sheets[1]!.drawings).toEqual([]);
  expect(cellsIn(gone, 0)).toEqual(['Row Labels', 'Sum of Price', 'Tea', 30, 'Grand Total', 30]);
  expect(gone.sheets[1]!.pivots![0]!.fields!['Item']).not.toHaveProperty('sliced');
});

test('a slicer filters as many pivot tables of the same data as one likes', () => {
  const made = press(inPivot(second, ['Item']), 1, 0, { does: 'choose', text: 'Tea' }), all = connectionsOf(made, pathOf(1));
  expect(all.map(({ name, isConnected }) => [name, isConnected])).toEqual([['PivotTable1', true], ['PivotTable2', false]]);
  const connect = (workbook: Workbook, pivots: readonly SlicedPivot[]): Workbook => applyAll(workbook, connectSlicer(workbook, null, pathOf(1), pivots, context).ops);
  const both = connect(made, all);
  expect(cellsIn(both, 5)).toEqual(['Row Labels', 'Sum of Price', 'North', 10, 'South', 20, 'Grand Total', 30]);
  const coffee = press(both, 1, 0, { does: 'choose', text: 'Coffee' });
  expect([cellsIn(coffee, 0).at(-1), cellsIn(coffee, 5).at(-1)]).toEqual([30, 30]);
  const one = connect(coffee, all.slice(1));
  expect(cellsIn(one, 5).at(-1)).toBe(30);
  expect(cellsIn(press(one, 1, 0, { does: 'clear' }), 0).at(-1)).toBe(30); // it shows the field itself, and stays as it was
  const none = connect(one, []);
  expect(none.sheets[1]!.drawings![0]!.slicer!.items).toMatchObject({ data: none.sheets[1]!.pivots![0]!.cache, field: 'Item' });
  expect(cellsIn(none, 5).at(-1)).toBe(100);
});

test('the order of the buttons is that of all that filter the same, and what they look like is their own', () => {
  const once = inPivot(pivoted, ['Item']), made = inPivot(once, ['Item']);
  const changed = applyAll(made, changeSlicer(made, null, pathOf(1, 1), { caption: null, columns: 2, descending: true }).ops), [first, other] = changed.sheets[1]!.drawings!;
  expect([chosenIn(changed, 1, 0), chosenIn(changed, 1, 1)]).toEqual([['+Tea', '+Coffee', '+(blank)'], ['+Tea', '+Coffee', '+(blank)']]);
  expect([first!.slicer!.caption, first!.slicer!.columns]).toEqual(['Item', undefined]);
  expect(other!.slicer).toMatchObject({ columns: 2, rowHeight: 19 });
  expect(other!.slicer).not.toHaveProperty('caption');
});

// ---- timelines ----

const timed = applyAll(pivoted, insertTimelines(pivoted, select(1, 'A4'), ['Date', 'Item'], context).ops);

test('a timeline has whole years around the days there are, and filters by a period', () => {
  expect(slicerFields(pivoted, select(1, 'A4'))!.filter(({ isDate }) => isDate).map(({ name }) => name)).toEqual(['Date']);
  expect(timed.sheets[1]!.drawings!.map(({ slicer }) => slicer)).toEqual([
    { caption: 'Date', items: { from: 'dates', field: 'Date', pivots: [{ sheet: pivoted.sheets[1]!.id, name: 'PivotTable1' }], level: 'months', start: '2026-01-01', end: '2028-01-01' } },
  ]);
  const january = press(timed, 1, 0, { does: 'dates', start: '2026-01-01', end: '2026-01-31' });
  expect(cellsIn(january, 0)).toEqual(['Row Labels', 'Sum of Price', 'Tea', 30, 'Grand Total', 30]);
  const longer = press(january, 1, 0, { does: 'dates', start: '2026-02-01', end: '2026-02-28', how: 'upTo' });
  expect(cellsIn(longer, 0).at(-1)).toBe(60);
  expect(chosenIn(longer, 1)).toMatchObject({ scroll: '2026-01-01', chosen: { start: '2026-01-01', end: '2026-02-28' } });
  const all = press(longer, 1, 0, { does: 'clear' });
  expect(cellsIn(all, 0)).toEqual(cellsIn(pivoted, 0));
  expect(chosenIn(all, 1)).not.toHaveProperty('chosen');
  const quarters = applyAll(longer, changeSlicer(longer, null, pathOf(1), { level: 'quarters', hides: ['level'] }).ops);
  expect(chosenIn(quarters, 1)).toMatchObject({ level: 'quarters', hides: ['level'] });
  expect(chosenDays(quarters, chosenIn(quarters, 1) as Parameters<typeof chosenDays>[1])).toEqual({ start: '2026-01-01', end: '2026-02-28' });
});

test('a period in which there is nothing leaves an empty table', () => {
  const none = press(timed, 1, 0, { does: 'dates', start: '2026-06-01', end: '2026-06-30' });
  expect(chosenIn(none, 1)).toMatchObject({ chosen: { start: '2026-06-01', end: '2026-06-30' } });
  expect(cellsIn(none, 0)).toEqual(['Row Labels', 'Sum of Price', 'Grand Total']);
});

test('filters of the table beside a slicer count for its buttons', () => {
  const made = inTable(['Region']), at = select(0, 'A2'), filtered = applyAll(made, filterColumn(made, at, 1, { type: 'values', values: ['Coffee'] }).ops);
  expect(hiddenRows(press(filtered, 0, 0, { does: 'choose', text: 'South' }))).toEqual([2, 3, 4, 5]);
  expect(hiddenRows(applyAll(filtered, clearFilter(filtered, at).ops))).toEqual([]);
});

// ---- what happens around them ----

const columnsOf = ({ sheets }: Workbook): unknown[] => sheets.flatMap(({ drawings = [] }) => drawings.map(({ slicer }) => slicer?.items.from === 'table' && slicer.items.column));

test('a slicer keeps its column when others come and go, and goes with it or with the table', () => {
  const made = inTable(['Region', 'Date']), after = (command: (workbook: Workbook) => { readonly ops: Parameters<typeof applyAll>[1] }): unknown[] => columnsOf(applyAll(made, command(made).ops));
  expect(columnsOf(made)).toEqual([0, 2]);
  expect(after((book) => insertLines(book, select(0, 'B1'), 'columns'))).toEqual([0, 3]);
  expect(after((book) => insertLines(book, select(0, 'A1'), 'rows'))).toEqual([0, 2]);
  expect(after((book) => deleteLines(book, select(0, 'A1'), 'columns'))).toEqual([1]);
  expect(after((book) => resizeTable(book, select(0, 'B2'), parseRange('B1:D5')!))).toEqual([1]);
  expect(after((book) => resizeTable(book, select(0, 'B2'), parseRange('A1:B5')!))).toEqual([0]);
  expect(after((book) => convertToRange(book, select(0, 'B2')))).toEqual([]);
  expect(after((book) => clear(book, select(0, 'A1:D5'), 'all'))).toEqual([]);
  expect(after((book) => moveCells(book, select(0, 'A1:D5'), select(0, 'A9')))).toEqual([0, 2]);
});

test('a slicer on another sheet goes when that of the table does', () => {
  const [sheet, other] = inTable(['Region']).sheets, { drawings, ...rest } = sheet!, apart = { ...data, sheets: [rest, { ...other!, drawings: drawings! }] };
  expect(columnsOf(applyAll(apart, deleteSheets(apart, select(0, 'A1')).ops))).toEqual([]);
  expect(columnsOf(applyAll(apart, insertLines(apart, select(0, 'A1'), 'columns').ops))).toEqual([0]);
});

test('the copy of a sheet has slicers of its own', () => {
  const made = applyAll(inTable(['Region']), duplicateSheet(inTable(['Region']), select(0, 'A1')).ops), own = press(made, 1, 0, { does: 'choose', text: 'North' });
  expect(hiddenRows(own)).toEqual([]);
  expect(own.sheets[1]!.tables![0]!.filter!.columns).toHaveProperty('0');
  const pivot = inPivot(pivoted, ['Item']), copied = applyAll(pivot, duplicateSheet(pivot, select(1, 'A1')).ops), tea = press(copied, 2, 0, { does: 'choose', text: 'Tea' });
  expect(cellsIn(tea, 0)).toEqual(cellsIn(pivoted, 0));
  expect(cellsIn({ ...tea, sheets: tea.sheets.slice(1) }, 0).at(-1)).toBe(30);
});

test('a pivot table with slicers can be changed and called something else', () => {
  const tea = press(inPivot(pivoted, ['Item']), 1, 0, { does: 'choose', text: 'Tea' });
  const changed = applyAll(tea, changePivot(tea, select(1, 'A4'), { name: 'Totals', rows: ['Region'] }, context).ops);
  expect(cellsIn(changed, 0)).toEqual(['Row Labels', 'Sum of Price', 'North', 10, 'South', 20, 'Grand Total', 30]);
  expect(cellsIn(press(changed, 1, 0, { does: 'clear' }), 0).at(-1)).toBe(100);
});
