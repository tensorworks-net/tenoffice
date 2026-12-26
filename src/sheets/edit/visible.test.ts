import { describe, expect, test } from 'vitest';
import type { Workbook } from '../model.ts';
import { clear } from './clear.ts';
import { copy } from './clip.ts';
import { enterText } from './enter.ts';
import { fillSeries, fillTo } from './fill.ts';
import { filterColumn } from './filter.ts';
import { changeDecimals, formatCells, toggleText } from './formats.ts';
import { setLink } from './links.ts';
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

test('what is left of a selection', () => {
  expect(visibleCells(book, at('A1:B6'), true).ranges).toBe('A1:B2 A4:B4 A6:B6');
  expect(visibleCells(book, at('B:B', 'B1'), true).ranges).toBe('B1:B2 B4 B6:B1048576');
  expect(visibleCells(book, at('A3'), true).ranges).toBe('A3');
  expect(visibleCells(list, at('A1:B6')).ranges).toBe('A1:B6');
});

describe('rows that a filter hides stay as they are', () => {
  const hidden = (now: Workbook): unknown =>
    Object.entries(cellsOf(now.sheets[0]!)).filter(([cell]) => /^[A-C][35]$/.test(cell));
  const x = workbook([sheet('X', { A1: 'x' })]);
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
