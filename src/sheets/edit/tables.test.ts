import { describe, expect, test } from 'vitest';
import type { SheetTable, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { clear } from './clear.ts';
import { enterText } from './enter.ts';
import { filterColumn } from './filter.ts';
import { addName, changeName, nameFormula, nameProblem, namesFromEdges, removeName } from './names.ts';
import type { SheetCommand } from './selection.ts';
import { deleteLines } from './structure.ts';
import { followTables } from './table-cells.ts';
import {
  convertToRange, createTable, renameTable, resizeTable, setTableStyle, setTotal, toggleHeader, toggleTotals,
} from './tables.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const list = { A1: 'n', B1: 'v', A2: 'a', B2: 1, A3: 'b', B3: 2 };
const table: SheetTable = {
  id: '1', name: 'T', range: 'A1:B3', columns: [{ name: 'n' }, { name: 'v' }], filter: { range: 'A1:B3' },
  style: { name: 'TableStyleMedium2', rowStripes: true },
};
const book = workbook(
  [sheet('S', { ...list, D1: '=SUM(T[v])', D2: '=T[@v]' }, { tables: [table] })], { styles: { Normal: { format: {} } } },
);

describe('making a table', () => {
  test('of the list around a cell', () => {
    const plain = workbook([sheet('S', { ...list, D1: 5 }, { filter: { range: 'A1:B3' } })]);
    const { tables: [made] = [], filter } = after(plain, createTable(plain, at('B2'))).sheets[0]!;
    expect(made).toMatchObject({
      name: 'Table1', range: 'A1:B3', columns: [{ name: 'n' }, { name: 'v' }], filter: { range: 'A1:B3' },
      style: { name: 'TableStyleMedium2' },
    });
    expect(filter).toBeUndefined();
    const above = workbook([sheet('S', { A1: 1, A2: 2, C4: 'h' }, { filter: { range: 'A3:C5' } })]);
    const result = after(above, createTable(above, at('A1:A2'), { header: false })).sheets[0]!;
    expect([result.tables![0]!.range, result.filter]).toEqual(['A1:A3', undefined]); // it got a header
  });
  test('names go above a list without them, and what is below makes room', () => {
    const plain = workbook([sheet('S', { A1: 1, B1: 2, A2: 3, A3: '=A1' })]), edit = createTable(plain, at('A1:B2'));
    const result = after(plain, edit).sheets[0]!;
    expect(cellsOf(result)).toEqual({ A1: 'Column1', B1: 'Column2', A2: 1, B2: 2, A3: 3, A4: '=A2' });
    expect(result.tables![0]!.range).toBe('A1:B3');
    expect(edit.selection.ranges).toBe('A1:B3');
  });
  test('a header with a text format keeps its name when checked again', () => {
    const plain = workbook([sheet('S', { A1: { value: 'Item', format: { number: '0;0;0;" "@ " "' } }, A2: 3 })]);
    const made = after(plain, createTable(plain, at('A1:A2'), { header: true }));
    expect(made.sheets[0]!.tables![0]!.columns[0]!.name).toBe(' Item  ');
    expect(followTables(made, 0)).toEqual([]);
  });
  test('headers are text, and none is there twice', () => {
    const plain = workbook([sheet('S', { A1: 2024, B1: 'x', C1: 'X', A2: 1 })]);
    const result = after(plain, createTable(plain, at('A1:D2'), { header: true })).sheets[0]!;
    expect(cellsOf(result)).toEqual({ A1: '2024', B1: 'x', C1: 'X2', A2: 1 });
  });
  test('not over another', () => expect(createTable(book, at('B3:C5')).ops).toEqual([]));
});

describe('changing a table', () => {
  test('size', () => {
    const wide = after(book, resizeTable(book, at('A2'), parseRange('A1:C5')!)).sheets[0]!;
    expect(wide.tables![0]).toMatchObject({
      range: 'A1:C5', columns: [{ name: 'n' }, { name: 'v' }, { name: 'Column1' }], filter: { range: 'A1:C5' },
    });
    expect(cellsOf(wide)['C1']).toBe('Column1');
    expect(after(book, resizeTable(book, at('A2'), parseRange('B1:B2')!)).sheets[0]!.tables![0]).toMatchObject({
      range: 'B1:B2', columns: [{ name: 'v' }],
    });
    expect(resizeTable(book, at('A2'), parseRange('A2:B5')!).ops).toEqual([]);
  });
  test('totals come and go, and come back as they were', () => {
    const below = workbook([sheet('S', { ...list, A4: 'below' }, { tables: [table] })]), on = after(below, toggleTotals(below, at('A2')));
    expect(cellsOf(on.sheets[0]!)).toMatchObject({ A4: 'Total', B4: '=SUBTOTAL(109,T[v])', A5: 'below' });
    expect(on.sheets[0]!.tables![0]).toMatchObject({ range: 'A1:B4', totals: true, filter: { range: 'A1:B3' } });
    const average = after(on, setTotal(on, at('B4'), { function: 'average' })), off = after(average, toggleTotals(average, at('A2')));
    expect(cellsOf(average.sheets[0]!)['B4']).toBe('=SUBTOTAL(101,T[v])');
    expect(cellsOf(off.sheets[0]!)).toEqual({ ...list, A5: 'below' });
    expect(off.sheets[0]!.tables![0]!.range).toBe('A1:B3');
    expect(cellsOf(after(off, toggleTotals(off, at('A2'))).sheets[0]!)).toMatchObject({ A4: 'Total', B4: '=SUBTOTAL(101,T[v])' });
    const own = after(on, setTotal(on, at('B4'), { formula: '=max(T[v])' })).sheets[0]!;
    expect(cellsOf(own)['B4']).toBe('=MAX(T[v])');
    expect(own.tables![0]!.columns[1]).toEqual({ name: 'v', totalsFunction: 'custom', totalsFormula: 'MAX(T[v])' });
  });
  test('there are no totals once their row has been deleted, but a part of the data', () => {
    const on = after(book, toggleTotals(book, at('A2'))), without = after(on, deleteLines(on, at('3:4'), 'rows')).sheets[0]!;
    expect([without.tables![0]!.range, without.tables![0]!.totals]).toEqual(['A1:B2', undefined]);
    expect(after(on, deleteLines(on, at('3:3'), 'rows')).sheets[0]!.tables![0]).toMatchObject({ range: 'A1:B3', totals: true });
  });
  test('totals are also what is typed there, or cleared', () => {
    const on = after(book, toggleTotals(book, at('A2')));
    const columns = (edit: SheetCommand) => after(on, edit).sheets[0]!.tables![0]!.columns;
    expect(columns(enterText(on, at('B4'), '=subtotal(104,T[v])'))[1]).toEqual({ name: 'v', totalsFunction: 'max' });
    expect(columns(enterText(on, at('B4'), '=1+1'))[1]).toEqual({ name: 'v', totalsFunction: 'custom', totalsFormula: '1+1' });
    expect(columns(enterText(on, at('A4'), 'All'))[0]).toEqual({ name: 'n', totalsLabel: 'All' });
    expect(columns(clear(on, at('A4:B4')))).toEqual([{ name: 'n' }, { name: 'v' }]);
    const counted = after(on, enterText(on, at('A4'), '3')).sheets[0]!; // text, as in Excel, which does not open the file otherwise
    expect([counted.tables![0]!.columns[0], counted.grid.cell(3, 0)?.value]).toEqual([{ name: 'n', totalsLabel: '3' }, '3']);
    expect(columns(enterText(on, at('C4'), '=1+1'))[2]).toEqual({ name: 'Column1', totalsFunction: 'custom', totalsFormula: '1+1' });
  });
  test('only where there is room', () => {
    const merged = workbook([sheet('S', { ...list, A4: 'x' }, { tables: [table], merges: ['A4:C4'] })]);
    expect(after(merged, resizeTable(merged, at('A2'), parseRange('A1:B4')!)).sheets[0]!).toMatchObject({
      merges: [], tables: [{ range: 'A1:B4' }],
    });
    expect(toggleTotals(merged, at('A2')).ops).toEqual([]);
    const plain = workbook([sheet('S', { A1: 1, B2: 1 }, { merges: ['A2:A3', 'A8:C8'] })]);
    expect(createTable(plain, at('A1:B3'), { header: false }).ops).toEqual([]);
    expect(after(plain, createTable(plain, at('A1:B3'), { header: true })).sheets[0]!.merges).toEqual(['A8:C8']);
  });
  test('header', () => {
    const off = after(book, toggleHeader(book, at('A2')));
    expect(off.sheets[0]!.tables![0]).toMatchObject({ range: 'A2:B3', header: false });
    expect(cellsOf(off.sheets[0]!)).not.toHaveProperty('A1');
    expect(cellsOf(after(off, toggleHeader(off, at('A2'))).sheets[0]!)).toEqual(cellsOf(book.sheets[0]!));
    const top = workbook([sheet(
      'S', { A1: 1, A2: 2, A3: 'below' },
      { tables: [{ id: '1', name: 'T', range: 'A1:A2', header: false, columns: [{ name: 'c' }] }] },
    )]);
    const on = after(top, toggleHeader(top, at('A1'))).sheets[0]!;
    expect(cellsOf(on)).toEqual({ A1: 'c', A2: 1, A3: 2, A4: 'below' });
    expect(on.tables![0]!.range).toBe('A1:A3');
  });
  test('name and style', () => {
    const named = after(book, renameTable(book, at('A2'), 'Sales')).sheets[0]!;
    expect(cellsOf(named)).toMatchObject({ D1: '=SUM(Sales[v])', D2: '=Sales[@v]' });
    expect(() => renameTable(book, at('A2'), 'A1')).toThrow("'A1' cannot be a name: it is a place in a sheet");
    expect(setTableStyle(book, at('A2'), { rowStripes: false, firstColumn: true }).ops).toEqual([
      { path: ['sheets', 0, 'tables', 0, 'style', 'rowStripes'], set: undefined }, {
        path: ['sheets', 0, 'tables', 0, 'style', 'firstColumn'], set: true,
      },
    ]);
  });
  test('a formula typed over a header is not one, and what called the column calls it by its new name', () => {
    const result = after(book, enterText(book, at('A9 B1', 'A9'), '=T[v]', { all: true })).sheets[0]!;
    expect(result.tables![0]!.columns[1]!.name).toBe('Column1');
    expect(cellsOf(result)).toMatchObject({ B1: 'Column1', A9: '=T[Column1]', D1: '=SUM(T[Column1])' });
  });
  test('where a filter goes, all rows are seen again', () => {
    const hides = (one: Workbook): boolean => one.sheets[0]!.grid.rowInfos.some(({ info }) => info.hidden);
    const criteria = { type: 'values', values: ['b'] } as const;
    const filtered = after(book, filterColumn(book, at('A1'), 0, criteria));
    const plain = workbook([sheet('S', list, { filter: { range: 'A1:B3' } })]);
    const hidden = after(plain, filterColumn(plain, at('A1'), 0, criteria));
    expect([hides(filtered), hides(hidden)]).toEqual([true, true]);
    expect(hides(after(filtered, toggleHeader(filtered, at('A1'))))).toBe(false);
    expect(hides(after(filtered, convertToRange(filtered, at('A1'))))).toBe(false);
    expect(hides(after(hidden, createTable(hidden, at('A1'))))).toBe(false);
    expect(hides(after(hidden, deleteLines(hidden, at('A:A', 'A1'), 'columns')))).toBe(true); // the filter is still there
    for (const one of [filtered, hidden]) expect(hides(after(one, deleteLines(one, at('A:B', 'A1'), 'columns')))).toBe(false);
  });
  test('back to plain cells, which look and calculate the same', () => {
    const result = after(book, convertToRange(book, at('A2'))).sheets[0]!;
    expect(result.tables).toEqual([]);
    expect(cellsOf(result)).toMatchObject({ D1: '=SUM($B$2:$B$3)', D2: '=$B2', A1: { value: 'n', format: { font: { bold: true } } } });
  });
});

describe('names', () => {
  const base = workbook(
    [sheet('S', { A1: 'North', B1: 'South East', A2: 1, B2: 2, C1: '=Rate*2+T!Rate' }), sheet('T', { A1: '=Rate', B1: '=[0]!Rate' })],
    { names: [{ name: 'Rate', formula: 'S!$A$2' }, { name: 'rate', sheet: 'T', formula: 'T!$A$9' }] },
  );

  test('which are good', () => {
    expect(['', 'a b', 'A1', 'r', 'R1C1', 'RATE', '1x', 'good.One'].map((name) => nameProblem(base, name))).toEqual([
      'empty', 'invalid', 'place', 'place', 'place', 'taken', 'invalid', undefined,
    ]);
    expect(nameProblem(base, 'Rate', { scope: 'S' })).toBeUndefined();
  });
  test('for what is selected, or a formula seen from the active cell', () => {
    expect(after(base, addName(base, at('A1:A2 B2'), { name: 'Data' })).names[2]).toEqual({ name: 'Data', formula: 'S!$A$1:$A$2,S!$B$2' });
    const left = after(base, addName(base, at('B2'), { name: 'Left', formula: '=a2*$A$1', scope: 'S' }));
    expect(left.names[2]).toEqual({ name: 'Left', formula: 'S!XFD1*S!$A$1', sheet: 'S' });
    expect(nameFormula(left, at('C5'), 2)).toBe('S!B5*S!$A$1');
  });
  test('formulas follow a new name, where it is that name they mean', () => {
    const renamed = after(base, changeName(base, at('A1'), 0, { name: 'Tax', comment: 'x' }));
    expect(renamed.names[0]).toEqual({ name: 'Tax', formula: 'S!$A$2', comment: 'x' });
    expect(cellsOf(renamed.sheets[0]!)['C1']).toBe('=Tax*2+T!Rate');
    expect(cellsOf(renamed.sheets[1]!)).toMatchObject({ A1: '=Rate', B1: '=[0]!Tax' });
    expect(cellsOf(after(base, changeName(base, at('A1'), 1, { name: 'Own' })).sheets[1]!)).toMatchObject({ A1: '=Own', B1: '=[0]!Rate' });
  });
  test('from the edges of a list, and gone', () => {
    expect(after(base, namesFromEdges(base, at('A1:B2'), { top: true })).names.slice(2)).toEqual([
      { name: 'North', formula: 'S!$A$2' }, { name: 'South_East', formula: 'S!$B$2' },
    ]);
    expect(after(base, removeName(base, at('A1'), 0)).names).toHaveLength(1);
  });
});
