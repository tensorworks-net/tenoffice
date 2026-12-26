import { describe, expect, test } from 'vitest';
import type { Cell, FilterColumn, Sheet, Workbook } from '../model.ts';
import { clearFilter, filterByCell, filterChoices, filterColumn, reapplyFilter, toggleFilter } from './filter.ts';
import { removeDuplicates } from './lists.ts';
import { regionOf } from './region.ts';
import type { SheetCommand } from './selection.ts';
import { sortByColumn, sortCells, type SortKey, type SortOptions } from './sort.ts';
import { after, at, cellsOf, sheet, workbook, type Cells } from './testing.ts';

const red = { type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } } as const;
const column = (book: Workbook, name = 'A'): unknown[] =>
  Object.entries(cellsOf(book.sheets[0]!)).filter(([cell]) => cell.startsWith(name)).map(([, value]) => value);
const list = (values: readonly Cells[string][], more: Partial<Sheet> = {}): Workbook =>
  workbook(
    [sheet('S', Object.fromEntries(values.map((value, i) => [`A${i + 1}`, value])), more)],
    { theme: { colors: {} } as Workbook['theme'] },
  );

describe('sorting', () => {
  type Options = SortOptions & Pick<SortKey, 'descending' | 'list'>;
  const sorted = (values: readonly Cells[string][], options: Options = {}): unknown[] => {
    const book = list(values), { descending = false, list: order, ...rest } = options;
    return column(after(book, sortCells(book, at(`A1:A${values.length}`), [{ at: 0, descending, ...(order && { list: order }) }], rest)));
  };
  test('numbers, text, truth values, errors', () => {
    const error: Cell = { value: { error: '#N/A' } };
    expect(sorted([true, 'b', error, 10, 'A', 9, false])).toEqual([9, 10, 'A', 'b', false, true, error.value]);
    expect(sorted(['b', 1, 'A'], { descending: true })).toEqual(['b', 'A', 1]);
  });
  test('blank cells are last in either direction', () => {
    const book = workbook([sheet('S', { A1: 1, A3: 2 })]);
    expect(cellsOf(after(book, sortCells(book, at('A1:A3'), [{ at: 0, descending: true }])).sheets[0]!)).toEqual({ A1: 2, A2: 1 });
  });
  test('a header stays, and an order of its own', () => {
    expect(sorted(['h', 'High', 'other', 'low', 'Middle'], { header: true, list: ['Low', 'Middle', 'High'] })).toEqual([
      'h', 'low', 'Middle', 'High', 'other',
    ]);
    expect(sorted(['B', 'b', 'a'], { caseSensitive: true })).toEqual(['a', 'b', 'B']);
  });
  test('by several keys, with formulas, links and comments going along', () => {
    const book = workbook([sheet(
      'S', { A1: 2, B1: 'x', C1: '=A1+$F$1', A2: 1, B2: 'y', C2: '=A2+A1', A3: 1, B3: 'a' },
      { links: [{ range: 'A1', link: { url: 'u' } }], comments: [{ id: 'c', cell: 'B2', text: { blocks: [] } }] },
    )]);
    const result = after(book, sortCells(book, at('A1:C3'), [{ at: 0 }, { at: 1 }])).sheets[0]!;
    expect(cellsOf(result)).toEqual({ A1: 1, B1: 'a', A2: 1, B2: 'y', C2: '=A2+A1', A3: 2, B3: 'x', C3: '=A3+$F$1' });
    expect(result).toMatchObject({
      links: [{ range: 'A3' }], comments: [{ cell: 'B2' }],
      sort: { range: 'A1:C3', keys: [{ range: 'A1:A3' }, { range: 'B1:B3' }] },
    });
  });
  test('hidden rows stay', () => {
    const book = list([3, 2, 1]);
    const hidden = after(
      book,
      { ops: [{ path: ['sheets', 0, 'grid'], edit: { rows: { hidden: true }, at: 1, count: 1 } }], selection: at('A1') },
    );
    expect(column(after(hidden, sortCells(hidden, at('A1:A3'), [{ at: 0 }])))).toEqual([1, 2, 3]);
  });
  test('by color, and columns', () => {
    const mark: Cell = { value: 2, format: { fill: red } };
    expect(sorted([1, mark, 3])).toEqual([1, mark, 3]);
    const book = list([1, mark, 3]);
    expect(column(after(book, sortCells(book, at('A1:A3'), [{ at: 0, by: 'cellColor', format: { fill: red } }])))).toEqual([mark, 1, 3]);
    const wide = workbook([sheet('S', { A1: 3, B1: 1, A2: 'c', B2: 'a' })]);
    expect(cellsOf(after(wide, sortCells(wide, at('A1:B2'), [{ at: 0 }], { byColumn: true })).sheets[0]!)).toEqual({
      A1: 1, B1: 3, A2: 'a', B2: 'c',
    });
    const filtered = { ...wide, sheets: [{ ...wide.sheets[0]!, filter: { range: 'A1:B2' } }] };
    const [one] = after(filtered, sortCells(filtered, at('A1:B2'), [{ at: 0 }], { byColumn: true })).sheets;
    expect([one!.filter, one!.sort?.byColumn]).toEqual([{ range: 'A1:B2' }, true]);
  });
  test('a table leaves its header, and columns of it take their names along', () => {
    const table = { id: '1', name: 'T', range: 'A1:B3', columns: [{ name: 'b' }, { name: 'a' }] };
    const book = workbook([sheet('S', { A1: 'b', B1: 'a', A2: 2, B2: 'x', A3: 1, B3: 'y' }, { tables: [table] })]);
    expect(cellsOf(after(book, sortByColumn(book, at('A2'), false)).sheets[0]!))
      .toEqual({ A1: 'b', B1: 'a', A2: 1, B2: 'y', A3: 2, B3: 'x' });
    const turned = after(book, sortCells(book, at('A1:B3'), [{ at: 0 }], { byColumn: true })).sheets[0]!;
    expect(turned.tables![0]!.columns.map(({ name }) => name)).toEqual([turned.grid.cell(0, 0)?.value, turned.grid.cell(0, 1)?.value]);
  });
  test('not with merged cells or array formulas', () => {
    expect(sortCells(list([2, 1], { merges: ['A1:B1'] }), at('A1:A2'), [{ at: 0 }]).ops).toEqual([]);
    expect(sortCells(list([2, { formula: 'B1:B2', array: 'A2:A3' }]), at('A1:A3'), [{ at: 0 }]).ops).toEqual([]);
    const spilled = list([{ formula: 'C1:C2', array: 'A1:A2', dynamic: true }, 9, 9]);
    expect(sortCells(spilled, at('A1:A3'), [{ at: 0 }]).ops).toEqual([]);
    expect(removeDuplicates(spilled, at('A1:A3'), { header: false }).ops).toEqual([]);
  });
  test('an array formula for one cell goes along', () => {
    const book = list([2, { value: 1, formula: 'SUM(B2:C2)', array: 'A2' }]);
    const { grid } = after(book, sortCells(book, at('A1:A2'), [{ at: 0 }])).sheets[0]!;
    expect(grid.cell(0, 0)).toMatchObject({ formula: 'SUM(B1:C1)', array: 'A1' });
  });
  test('one cell stands for the list around it, whose header is seen by what is below', () => {
    const book = list(['Name', 3, 1]);
    expect(regionOf(book, at('A2'))).toEqual({ range: { top: 0, left: 0, bottom: 2, right: 0 }, header: true });
    expect(regionOf(list(['b', 'a']), at('A2')).header).toBe(false);
    expect(column(after(book, sortByColumn(book, at('A2'))))).toEqual(['Name', 1, 3]);
  });
});

describe('filters', () => {
  const date = (value: number): Cell => ({ value, format: { number: 'm/d/yyyy' } });
  const now = new Date(2024, 1, 14);
  const filtered = (values: readonly Cells[string][]): Workbook =>
    list(['h', ...values], { filter: { range: `A1:A${values.length + 1}` } });
  const shown = (book: Workbook): number[] =>
    Array.from({ length: book.sheets[0]!.grid.used!.bottom }, (_, i) => i + 1).filter((row) => !book.sheets[0]!.grid.row(row)?.hidden);
  const passes = (values: readonly Cells[string][], criteria: FilterColumn): number[] => {
    const book = filtered(values);
    return shown(after(book, filterColumn(book, at('A1'), 0, criteria, { now })));
  };
  const custom = (operator: 'equal' | 'notEqual' | 'greaterThan' | 'lessThanOrEqual', value: string): FilterColumn =>
    ({ type: 'custom', conditions: [{ operator, value }] });

  test.each<[string, readonly Cells[string][], FilterColumn, number[]]>([
    [
      'values as they are shown', ['a', 'B', { value: 0.5, format: { number: '0%' } }, 'c'],
      { type: 'values', values: ['b', '50%'] }, [2, 3],
    ],
    ['blank cells', ['a', '', 'c'], { type: 'values', values: ['a'], blanks: true }, [1, 2]],
    [
      'dates by month', [date(45292), date(45323), date(45324)],
      { type: 'values', values: [], dates: [{ group: 'month', year: 2024, month: 2 }] }, [2, 3],
    ],
    ['comparisons', [1, 5, 'x', 9], custom('greaterThan', '4'), [2, 4]],
    ['text with *', ['apple', 'pear', 'Ape'], custom('equal', 'ap*'), [1, 3]],
    ['not equal', ['apple', 5, 'pear'], custom('notEqual', 'apple'), [2, 3]],
    ['not blank', ['a', '', 1], custom('notEqual', ' '), [1, 3]],
    [
      'two conditions', [1, 5, 9],
      { type: 'custom', and: true, conditions: [{ operator: 'greaterThan', value: '1' }, { operator: 'lessThan', value: '9' }] },
      [2],
    ],
    ['the top ones', [1, 5, 9, 5], { type: 'top', count: 2 }, [2, 3, 4]],
    ['the bottom half', [1, 5, 9, 7], { type: 'top', count: 50, percent: true, bottom: true }, [1, 2]],
    ['above average', [1, 5, 9], { type: 'dynamic', kind: 'aboveAverage' }, [3]],
    ['this week', [date(45333), date(45334), date(45340), date(45341)], { type: 'dynamic', kind: 'thisWeek' }, [1, 2]],
    ['the first quarter of any year', [date(45292), date(45000), date(45400)], { type: 'dynamic', kind: 'Q1' }, [1, 2]],
    ['a color', [1, { value: 2, format: { fill: red } }], { type: 'color', format: { fill: red } }, [2]],
  ])('%s', (_, values, criteria, rows) => expect(passes(values, criteria)).toEqual(rows));

  test('come and go with their buttons', () => {
    const book = list(['h', 1, 2]), set = after(book, toggleFilter(book, at('A2')));
    expect(set.sheets[0]!.filter).toEqual({ range: 'A1:A3' });
    const one = after(set, filterColumn(set, at('A2'), 0, custom('equal', '1')));
    expect(shown(one)).toEqual([1]);
    expect(shown(after(one, clearFilter(one, at('A2'))))).toEqual([1, 2]);
    const gone = after(one, toggleFilter(one, at('A2')));
    expect(gone.sheets[0]!.filter).toBeUndefined();
    expect(shown(gone)).toEqual([1, 2]);
  });
  test('rows added below are judged when it is applied again', () => {
    const book = filtered([1, 2]), one = after(book, filterColumn(book, at('A1'), 0, custom('equal', '1')));
    const more: SheetCommand = { ops: [{ path: ['sheets', 0, 'grid'], edit: { cells: [[3, 0, { value: 2 }]] } }], selection: at('A1') };
    const added = after(one, more);
    const again = after(added, reapplyFilter(added, at('A1')));
    expect(shown(again)).toEqual([1]);
    expect(again.sheets[0]!.filter!.range).toBe('A1:A4');
  });
  test('but not those of a table', () => {
    const table = { id: '1', name: 'T', range: 'A4:A5', columns: [{ name: 't' }] };
    const book = list(['h', 1, 2, 't', 3], { tables: [table], filter: { range: 'A1:A3' } });
    expect(after(book, filterColumn(book, at('A1'), 0, custom('equal', '1'))).sheets[0]!.filter!.range).toBe('A1:A3');
  });
  test('a table has its own', () => {
    const table = { id: '1', name: 'T', range: 'A1:A4', totals: true, columns: [{ name: 'h' }] };
    const book = list(['h', 1, 2, 'sum'], { tables: [table] });
    const set = after(book, toggleFilter(book, at('A2'))), one = after(set, filterColumn(set, at('A2'), 0, custom('equal', '2')));
    expect(one.sheets[0]!.tables![0]!.filter).toMatchObject({ range: 'A1:A3' });
    expect(shown(one)).toEqual([2, 3]);
  });
  test('of a list are not over a table', () => {
    const table = { id: '1', name: 'T', range: 'C1:C3', columns: [{ name: 'c' }] };
    const book = workbook([sheet('S', { A1: 'a', A2: 1, C1: 'c', C2: 1 }, { tables: [table] })]);
    expect(toggleFilter(book, at('A1:C3', 'B1')).ops).toEqual([]);
  });
  test('keep the average of their own column', () => {
    const book = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 100, B2: 1, A3: 200, B3: 3 }, { filter: { range: 'A1:B3' } })]);
    const one = after(book, filterColumn(book, at('A1'), 1, { type: 'dynamic', kind: 'aboveAverage' }));
    expect(one.sheets[0]!.filter!.columns![1]).toMatchObject({ value: 2 });
    expect(shown(one)).toEqual([2]);
  });
  test('what a column has to choose from', () => {
    const book = filtered(['b', 'a', 'B', '', 3, date(45292)]);
    const one = after(book, filterColumn(book, at('A1'), 0, { type: 'values', values: ['a'] }));
    expect(filterChoices(one, at('A1'), 0)).toMatchObject({
      kind: 'text', texts: [
        { text: '3', count: 1, chosen: false }, { text: 'a', count: 1, chosen: true }, { text: 'b', count: 2, chosen: false },
      ],
      dates: [{ year: 2024, month: 1, day: 1, count: 1 }], blanks: { count: 1, chosen: false },
    });
  });
  test('by the cell itself', () => {
    const book = list(['h', 1, 2, 1]);
    expect(shown(after(book, filterByCell(book, at('A2'))))).toEqual([1, 3]);
  });
});
