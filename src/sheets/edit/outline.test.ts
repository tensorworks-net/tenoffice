import { describe, expect, test } from 'vitest';
import { outlineGroups } from '../layout/headings.ts';
import { environment } from '../layout/testing.ts';
import type { Workbook } from '../model.ts';
import { addSubtotals, clearOutline, foldGroup, groupLines, removeSubtotals, showLevels } from './outline.ts';
import { autofit, hideLines, setSize, showLines } from './sizes.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const rows = (book: Workbook) => book.sheets[0]!.grid.rowInfos.map(({ at: first, count, info }) => [first, count, info]);

describe('outlines', () => {
  const book = workbook([sheet('S')]), outer = after(book, groupLines(book, at('2:7'), 'rows'));
  const both = after(outer, groupLines(outer, at('3:4'), 'rows'));
  const group = (from: number) => outlineGroups(both.sheets[0]!, 'rows', 0, 20).find((one) => one.from === from)!;

  test('groups in groups', () => {
    expect(rows(both)).toEqual([[1, 1, { level: 1 }], [2, 2, { level: 2 }], [4, 3, { level: 1 }]]);
    const one = after(both, groupLines(both, at('3:4'), 'rows', -1));
    expect(rows(one)).toEqual([[1, 6, { level: 1 }]]);
  });
  test('fold and unfold, with those within staying as they were', () => {
    const inner = after(both, foldGroup(both, at('A1'), 'rows', group(2), true));
    const all = after(inner, foldGroup(inner, at('A1'), 'rows', group(1), true));
    expect(rows(all)).toEqual([
      [1, 1, { level: 1, hidden: true }], [2, 2, { level: 2, hidden: true }],
      [4, 1, { level: 1, hidden: true, collapsed: true }], [5, 2, { level: 1, hidden: true }], [7, 1, { collapsed: true }],
    ]);
    const open = after(all, foldGroup(all, at('A1'), 'rows', group(1), false));
    expect(rows(open)).toEqual(rows(inner));
  });
  test('levels at once, and none', () => {
    const one = after(both, showLevels(both, at('A1'), 'rows', 2));
    expect(rows(one).filter(([, , info]) => (info as { hidden?: boolean }).hidden)).toEqual([[2, 2, { level: 2, hidden: true }]]);
    expect(rows(after(one, showLevels(one, at('A1'), 'rows', 3))).some(([, , info]) => (info as { hidden?: boolean }).hidden)).toBe(false);
    expect(rows(after(one, clearOutline(one, at('A1'))))).toEqual([]);
  });
});

describe('subtotals', () => {
  const book = workbook([sheet('S', { A1: 'Area', B1: 'n', A2: 'East', B2: 1, A3: 'East', B3: 2, A4: 'West', B4: 3, A6: 'below' })]);
  const added = addSubtotals(book, at('A1:B4'), { by: 0, columns: [1] }), result = after(book, added), bold = { font: { bold: true } };

  test('behind each group and at the end', () => {
    expect(cellsOf(result.sheets[0]!)).toMatchObject({
      A3: 'East', A4: { value: 'East Total', format: bold }, B4: { formula: 'SUBTOTAL(9,B2:B3)', format: bold },
      A6: { value: 'West Total' }, B6: { formula: 'SUBTOTAL(9,B5:B5)' },
      A7: { value: 'Grand Total' }, B7: { formula: 'SUBTOTAL(9,B2:B6)' }, A9: 'below',
    });
    expect(added.selection.ranges).toBe('A1:B7');
    expect(rows(result)).toEqual([[1, 2, { level: 2 }], [3, 1, { level: 1 }], [4, 1, { level: 2 }], [5, 1, { level: 1 }]]);
  });
  test('go again without a trace, and are replaced', () => {
    const back = after(result, removeSubtotals(result, added.selection)).sheets[0]!;
    expect(cellsOf(back)).toEqual(cellsOf(book.sheets[0]!));
    expect(back.grid.rowInfos).toEqual([]);
    const again = after(result, addSubtotals(result, added.selection, { by: 0, columns: [1], function: 'max' }));
    expect(cellsOf(again.sheets[0]!)).toMatchObject({
      A4: { value: 'East Total' }, B4: { formula: 'SUBTOTAL(4,B2:B3)' }, A7: { value: 'Grand Total' },
    });
  });
  test('not where cells are merged, or of columns outside', () => {
    const merged = workbook([{ ...book.sheets[0]!, merges: ['A2:A3'] }]);
    expect(addSubtotals(merged, at('A1:B4'), { by: 0, columns: [1] }).ops).toEqual([]);
    expect(addSubtotals(book, at('A1:B4'), { by: 0, columns: [2] }).ops).toEqual([]);
  });
  test('a second kind beside the first', () => {
    const two = after(
      result,
      addSubtotals(
        result, added.selection,
        { by: 0, columns: [1], function: 'max', replace: false, label: (group) => `${group} Max`, total: 'Max' },
      ),
    );
    expect(cellsOf(two.sheets[0]!)).toMatchObject({
      A4: { value: 'East Max' }, B4: { formula: 'SUBTOTAL(4,B2:B3)' }, A5: { value: 'East Total' },
      B5: { formula: 'SUBTOTAL(9,B2:B3)' }, A7: { value: 'West Max' }, A8: { value: 'West Total' },
      A9: { value: 'Grand Total' }, A10: { value: 'Max' },
    });
    expect(two.sheets[0]!.grid.row(1)?.level).toBe(3);
    expect(two.sheets[0]!.grid.row(3)?.level).toBe(2);
    expect(two.sheets[0]!.grid.row(4)?.level).toBe(1);
  });
});

describe('sizes', () => {
  const book = workbook([sheet('S', { A1: 'wide enough to need more than usual', B2: { value: 'x', format: { font: { size: 30 } } } })]);
  test('set and hidden', () => {
    expect(after(book, setSize(book, at('A1:B1'), 'columns', 20)).sheets[0]!.grid.columnInfos).toEqual([{
      at: 0, count: 2, info: { width: 20, custom: true },
    }]);
    const hidden = after(book, hideLines(book, at('2:3'), 'rows'));
    expect(rows(hidden)).toEqual([[1, 2, { hidden: true }]]);
    expect(rows(after(hidden, showLines(hidden, at('A1'), 'rows')))).toEqual([]);
    expect(rows(after(hidden, showLines(hidden, at('A1:A9'), 'rows')))).toEqual([]);
  });
  test('as the contents need', () => {
    const fitted = after(book, autofit(book, at('A:B'), 'columns', environment)).sheets[0]!.grid;
    expect(fitted.column(0)!.width).toBeGreaterThan(25);
    expect(fitted.column(1)!.width).toBeLessThan(8);
    const high = after(book, setSize(book, at('1:2'), 'rows', 100));
    const back = after(high, autofit(high, at('1:2'), 'rows', environment)).sheets[0]!.grid;
    expect(back.row(1)).toEqual({ height: expect.any(Number) as number });
    expect(back.row(1)!.height).toBeGreaterThan(30);
    expect(back.row(1)!.height).toBeLessThan(60);
  });
});
