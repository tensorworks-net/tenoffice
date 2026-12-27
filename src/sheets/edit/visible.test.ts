import { describe, expect, test } from 'vitest';
import type { Workbook } from '../model.ts';
import { clear } from './clear.ts';
import { copy } from './clip.ts';
import { enterText } from './enter.ts';
import { fillSeries, fillTo } from './fill.ts';
import { clearFilter, filterColumn, reapplyFilter, toggleFilter } from './filter.ts';
import { applyStyle, changeDecimals, formatCells, toggleText } from './formats.ts';
import { setLink } from './links.ts';
import { moveCells, moveLines } from './move.ts';
import { paste } from './paste.ts';
import type { SheetCommand } from './selection.ts';
import { SharedWorkbook } from './shared.ts';
import { deleteLines } from './structure.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';
import { visibleCells } from './visible.ts';

const list = workbook([sheet('S', {
  A1: 'n', B1: 'm', A2: 1, B2: 'x', A3: 2, B3: 'y', A4: 3, B4: 'v', A5: 2, B5: 'z', A6: 4, B6: 'w', D3: 'beside',
}, { filter: { range: 'A1:B6' } })]);
const book = after(list, filterColumn(list, at('A1'), 0, { type: 'values', values: ['1', '3', '4'] })); // rows 3 and 5 are hidden

test('a hidden button alone leaves manually hidden rows in a copy and a fill', () => {
  const source = workbook([{ ...book.sheets[0]!, filter: { range: 'A1:B6', columns: { 0: { type: 'none', hiddenButton: true } } } }]);
  expect(copy(source, at('A3'))?.rows).toEqual([[2, 2]]);
  const filled = after(source, fillTo(source, at('A3'), { top: 2, left: 0, bottom: 2, right: 1 }));
  expect(filled.sheets[0]!.grid.cell(2, 1)?.value).toBe(2);
  for (const command of [clearFilter, reapplyFilter, toggleFilter]) {
    expect(after(source, command(source, at('A1'))).sheets[0]!.grid.row(2)?.hidden).toBe(true);
  }
});

test('clearing a criterion or all criteria keeps a hidden dropdown', () => {
  const buttons = { 0: { type: 'none', hiddenButton: true } } as const;
  const source = workbook([{ ...list.sheets[0]!, filter: { range: 'A1:B6', columns: buttons } }]);
  const filtered = after(source, filterColumn(source, at('A1'), 0, { type: 'values', values: ['1'] }));
  expect(filtered.sheets[0]!.grid.row(2)?.hidden).toBe(true);
  for (const command of [clearFilter(filtered, at('A1')), filterColumn(filtered, at('A1'), 0, undefined)]) {
    const cleared = after(filtered, command).sheets[0]!;
    expect(cleared.filter?.columns).toEqual(buttons);
    expect(cleared.grid.row(2)?.hidden).toBeFalsy();
  }
});

test('moving a block of rows removes exactly the rows that moved, including filtered ones', () => {
  const source = workbook([sheet('S', { A1: 'n', A2: 1, A3: 2, A4: 3, A5: 4, A6: 5, A7: 'below' }, { filter: { range: 'A1:A6' } })]);
  const filtered = after(source, filterColumn(source, at('A1'), 0, { type: 'values', values: ['1', '3', '4', '5', 'below'] }));
  const edit = moveLines(filtered, at('2:4', 'A2'), 'rows', 6), moved = after(filtered, edit).sheets[0]!;
  expect(edit.selection.ranges).toBe('4:6');
  expect(cellsOf(moved)).toEqual({ A1: 'n', A2: 4, A3: 5, A4: 1, A5: 2, A6: 3, A7: 'below' });
  expect(moved.grid.row(4)?.hidden).toBe(true);
});

test('what is left of a selection', () => {
  expect(visibleCells(book, at('A1:B6'), true).ranges).toBe('A1:B2 A4:B4 A6:B6');
  expect(visibleCells(book, at('B:B', 'B1'), true).ranges).toBe('B1:B2 B4 B6:B1048576');
  expect(visibleCells(book, at('A3'), true).ranges).toBe('A3');
  expect(visibleCells(list, at('A1:B6')).ranges).toBe('A1:B6');
});

test('visible cells on a sheet with only a few rows shown by default', () => {
  const grid = list.sheets[0]!.grid.edited({ rows: { height: 15 }, at: 1, count: 2 })
    .edited({ rows: { hidden: true }, at: 3, count: 1 }).edited({ rows: { hidden: false }, at: 1_048_575, count: 1 });
  const source = workbook([sheet('S', {}, { grid, defaults: { zeroHeight: true } })]);
  expect(visibleCells(source, at('A:A', 'A1'))).toEqual(at('A2:A3 A1048576'));
  expect(visibleCells(source, at('A1:A6'), true)).toEqual(at('A1:A6'));
});

test('overlapping filters count hidden rows once and leave headers outside their own filter', () => {
  const source = workbook([sheet('S', {}, {
    grid: list.sheets[0]!.grid.edited({ rows: { hidden: true }, at: 0, count: 9 }),
    tables: ['A1:A3', 'B2:B5', 'A6:A9'].map((range, i) => ({
      id: String(i), name: 'Table' + (i + 1), range, columns: [{ name: 'n' }],
      filter: { range, columns: { 0: { type: 'values', values: ['other'] } } },
    })),
  })]);
  expect(visibleCells(source, at('A1:A10'), true).ranges).toBe('A1 A6 A10');
});

describe('rows that a filter hides stay as they are', () => {
  const hidden = (now: Workbook): unknown =>
    Object.entries(cellsOf(now.sheets[0]!)).filter(([cell]) => /^[A-C][35]$/.test(cell));
  const x = workbook([sheet('X', { A1: 'x' })]);
  test('a selection that became entirely hidden keeps its address without writing to hidden cells', () => {
    const hidden = at('B3 B5');
    expect(visibleCells(book, hidden, true)).toEqual(hidden);
    expect(copy(book, hidden)).toBeUndefined();
    expect(clear(book, hidden, 'all').ops).toEqual([]);
    expect(enterText(book, hidden, 'changed', { all: true }).ops).toEqual([]);
    expect(setLink(book, hidden, { url: 'https://example.com' }).ops).toEqual([]);
    expect(toggleText(book, hidden, 'bold').ops).toEqual([]);
    expect(applyStyle(book, hidden, 'Good').ops).toEqual([]);
    expect(paste(book, hidden, copy(x, at('A1'))!).ops).toEqual([]);
    expect(deleteLines(book, hidden, 'rows').ops).toEqual([]);
  });
  test('a filtered range on its own is skipped in a larger selection', () => {
    const mixed = at('B3 B5:B6');
    expect(visibleCells(book, mixed, true)).toEqual(at('B6'));
    expect(copy(book, mixed)?.rows).toEqual([[5, 5]]);
    expect(cellsOf(after(book, enterText(book, mixed, 'q', { all: true })).sheets[0]!)).toMatchObject({ B3: 'y', B5: 'z', B6: 'q' });
  });
  test('cutting a rectangle into another sheet keeps each link with its cell across filtered gaps', () => {
    const url = 'https://example.org';
    const source = { ...book.sheets[0]!, links: [{ range: 'B4', link: { url } }] };
    const both = workbook([source, sheet('Other', {})]);
    const moved = after(both, moveCells(both, at('B2:B4'), at('C1', 'C1', 1))).sheets[1]!;
    expect(cellsOf(moved)).toMatchObject({ C1: 'x', C2: 'y', C3: 'v' });
    expect(moved.links).toEqual([{ range: 'C3', link: { url } }]);
  });
  test.each<[string, SheetCommand, object]>([
    ['clearing', clear(book, at('A2:B6')), { A3: 2, D3: 'beside' }],
    ['clearing everything', clear(book, at('A:B', 'A1'), 'all'), { A3: 2 }],
    ['formatting', formatCells(book, at('B2:B6'), { font: { bold: true } }), { B4: { value: 'v', format: { font: { bold: true } } } }],
    ['whole columns', toggleText(book, at('B:B', 'B1'), 'bold'), { B6: { value: 'w', format: { font: { bold: true } } } }],
    ['decimals', changeDecimals(book, at('A2:A6'), 1), { A4: { value: 3, format: { number: '0.0' } } }],
    ['typing into all', enterText(book, at('B2:B6'), 'q', { all: true }), { B2: 'q', B4: 'q', B6: 'q' }],
    ['links', setLink(book, at('B2:B6'), { url: 'https://example.com' }), {}],
    ['one copied cell', paste(book, at('B2:B6'), copy(x, at('A1'))!), { B2: 'x', B4: 'x', B6: 'x' }],
    ['a series', fillSeries(book, at('A2:A6'), { type: 'linear' }), { A2: 1, A4: 2, A6: 3 }],
    ['the handle to the right', fillTo(book, at('A2:A6'), { top: 1, left: 0, bottom: 5, right: 1 }), { B2: 1, B4: 3, B6: 4 }],
    ['the handle back', fillTo(book, at('A1:B6'), { top: 0, left: 0, bottom: 5, right: 0 }), { B3: 'y' }],
  ])('%s', (_, command, expected) => {
    const now = after(book, command);
    expect(hidden(now)).toEqual(hidden(book));
    expect(cellsOf(now.sheets[0]!)).toMatchObject(expected);
  });
  test('deleting rows', () => {
    const now = after(book, deleteLines(book, at('A2:A6'), 'rows')).sheets[0]!;
    expect(cellsOf(now)).toEqual({ A1: 'n', B1: 'm', A2: 2, B2: 'y', A3: 2, B3: 'z', D2: 'beside' });
  });
  test('they are not part of what is repeated', () => {
    const now = after(book, fillTo(book, at('A2:A4'), { top: 1, left: 0, bottom: 7, right: 0 })).sheets[0]!;
    expect(cellsOf(now)).toMatchObject({ A3: 2, A5: 2, A6: 5, A7: 7, A8: 9 });
  });
});

test('a filter that hides a thousand single rows is one edit of them, also for others', () => {
  const values = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`A${i + 1}`, i ? i % 2 : 'n']));
  const long = workbook([sheet('S', values, { filter: { range: 'A1:A2001' } })]);
  const [one, other] = [1, 2].map((id) => new SharedWorkbook(long, id));
  const { ops } = filterColumn(long, at('A1'), 0, { type: 'values', values: ['1'] });
  expect(ops.length).toBe(2);
  one!.commit(ops);
  other!.merge(one!.changes());
  for (const { document } of [one!, other!]) {
    expect(document.sheets[0]!.grid.rowInfos.length).toBe(1000);
    expect(document.sheets[0]!.grid.row(2)?.hidden).toBe(true);
  }
});
