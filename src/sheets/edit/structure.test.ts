import { describe, expect, test } from 'vitest';
import type { Sheet, Workbook } from '../model.ts';
import { clear } from './clear.ts';
import { copy } from './clip.ts';
import { enterText } from './enter.ts';
import { linkAt, setLink } from './links.ts';
import { hasMerges, mergeCells, unmergeCells } from './merges.ts';
import { moveLines } from './move.ts';
import { paste } from './paste.ts';
import type { SheetCommand } from './selection.ts';
import { deleteCells, deleteLines, insertCells, insertLines } from './structure.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const bold = { font: { bold: true } };
const first = (book: Workbook, edit: SheetCommand): Sheet => after(book, edit).sheets[0]!;
const table = { id: '1', name: 'T', range: 'A1:B3', columns: [{ name: 'a' }, { name: 'b', formula: 'A2*2' }] };

describe('rows and columns', () => {
  const more: Partial<Sheet> = { conditions: [{ ranges: 'A1:A2', priority: 1, rule: { type: 'duplicates' } }] };
  const book = workbook([sheet('S', { A1: 1, A2: { value: 2, format: bold }, A3: 3, B3: '=A1+A3' }, more)]);

  test('new rows look like the one above, and formulas follow', () => {
    const result = first(book, insertLines(book, at('A3:A4'), 'rows'));
    expect(cellsOf(result)).toEqual({
      A1: 1, A2: { value: 2, format: bold }, A3: { format: bold }, A4: { format: bold }, A5: 3, B5: '=A1+A5',
    });
    expect(result.conditions![0]!.ranges).toBe('A1:A4');
  });
  test('before each of several rows as many as it has', () => {
    const edit = insertLines(book, at('A3 A1:A2', 'A1'), 'rows');
    expect(Object.keys(cellsOf(first(book, insertLines(book, at('1:1 3:3'), 'rows'))))).toEqual(['A2', 'A3', 'A4', 'A5', 'B5']);
    expect(edit.selection).toEqual({ path: ['sheets', 0], ranges: '1:3', active: 'A1' });
  });
  test('go, and what refers to them is lost', () => {
    expect(cellsOf(first(book, deleteLines(book, at('A1'), 'rows')))).toEqual({ A1: { value: 2, format: bold }, A2: 3, B2: '=#REF!+A2' });
    expect(cellsOf(first(book, deleteLines(book, at('A:A'), 'columns')))).toEqual({ A3: '=#REF!+#REF!' });
  });
  test('a table that loses all its rows has an empty one', () => {
    const list = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1, A3: 2, A4: 'below' }, { tables: [table] })]);
    const result = first(list, deleteLines(list, at('A2:A3'), 'rows'));
    expect(cellsOf(result)).toEqual({ A1: 'a', B1: 'b', A3: 'below' });
    expect(result.tables![0]!.range).toBe('A1:B2');
  });
  test('a whole merged row keeps its content', () => {
    const wide = workbook([sheet('S', { A4: 'title' }, { merges: ['4:4', 'A1:B1'] })]);
    const { merges, grid } = first(wide, insertLines(wide, at('A3:B4'), 'columns'));
    expect([merges, grid.cell(3, 2)?.value]).toEqual([['C4:XFD4', 'C1:D1'], 'title']);
    expect(first(wide, insertLines(wide, at('B1'), 'columns')).merges).toEqual(['4:4', 'A1:C1']);
  });
  test('nor does it get one over merged cells', () => {
    const list = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1, A3: 2 }, { tables: [table], merges: ['B4:D6'] })]);
    const { tables, merges } = first(list, deleteLines(list, at('A2:A5'), 'rows'));
    expect([tables![0]!.range, merges]).toEqual(['A1:B2', []]);
  });
  test('nothing is pushed over the end, or into an array formula', () => {
    const full = workbook([sheet('S', { A1048576: 1 })]), array = workbook([sheet('S', { A1: { formula: 'B1:B3', array: 'A1:A3' } })]);
    expect(insertLines(full, at('A1'), 'rows').ops).toEqual([]);
    expect(insertLines(workbook([sheet('S')]), at('A:A'), 'rows').ops).toEqual([]); // as many as there are
    expect(insertLines(array, at('A2'), 'rows').ops).toEqual([]);
    const whole = workbook([sheet('S', { C1: { formula: 'B:B', array: 'C:C' } })]);
    expect(insertLines(whole, at('A1'), 'rows').ops).toEqual([]);
    expect(insertLines(whole, at('A1'), 'columns').ops).not.toEqual([]);
    expect(deleteLines(array, at('A2'), 'rows').ops).toEqual([]);
    expect(deleteLines(array, at('A1:A3'), 'rows').ops).not.toEqual([]);
  });
  test('several insertions leave room for the whole array, including results not yet saved', () => {
    const near = workbook([sheet('S', { A5: { formula: '1', array: 'A5:A1048575' } })]);
    for (const where of ['A1:A2', 'A1 A3']) {
      expect(insertLines(near, at(where), 'rows').ops).toEqual([]);
      expect(insertCells(near, at(where), 'down').ops).toEqual([]);
    }
    const last = first(near, insertLines(near, at('A1'), 'rows'));
    expect(last.grid.cell(5, 0)?.array).toBe('A6:A1048576');
    const wide = workbook([sheet('S', { D1: { formula: '1', array: 'D1:XFC1' } })]);
    expect(insertLines(wide, at('A:B'), 'columns').ops).toEqual([]);
    expect(insertCells(wide, at('B1:C1'), 'right').ops).toEqual([]);
  });
  test('new rows and columns have to fit, even after other insertions', () => {
    expect(insertLines(book, at('1:1 1048576:1048576'), 'rows').ops).toEqual([]);
    expect(insertLines(book, at('A:A XFD:XFD'), 'columns').ops).toEqual([]);
    expect(moveLines(book, at('1:2'), 'rows', -1).ops).toEqual([]);
    expect(moveLines(book, at('A:A'), 'columns', 16_385).ops).toEqual([]);
  });
  test('inserting cells only needs room in the columns or rows that move', () => {
    const near = workbook([sheet('S', { A1: 1, B1048576: 2, XFD2: 3 })]);
    expect(cellsOf(first(near, insertCells(near, at('A1'), 'down')))).toEqual({ A2: 1, B1048576: 2, XFD2: 3 });
    expect(cellsOf(first(near, insertCells(near, at('A1'), 'right')))).toEqual({ B1: 1, B1048576: 2, XFD2: 3 });
    expect(insertCells(near, at('A1:B1'), 'down').ops).toEqual([]);
    expect(insertCells(near, at('A1:A2'), 'right').ops).toEqual([]);
  });
  test('a pivot table stays whole, and goes with all its cells', () => {
    const own = workbook([sheet('S', { A1: 'x', B2: 'Sum', B3: 1, B4: 2 }, { pivots: [{ name: 'P', range: 'B2:B4' }] })]);
    const pivots = (edit: SheetCommand) => first(own, edit).pivots!.map(({ range }) => range);
    for (const edit of [
      insertLines(own, at('A3'), 'rows'), deleteLines(own, at('A3'), 'rows'), enterText(own, at('B3'), '5'), clear(own, at('B3:B9')),
    ]) expect(edit.ops).toEqual([]);
    expect([pivots(insertLines(own, at('A2'), 'rows')), pivots(deleteLines(own, at('A1'), 'rows'))]).toEqual([['B3:B5'], ['B1:B3']]);
    expect([pivots(clear(own, at('B2:B4'))), pivots(paste(own, at('B1:B4'), copy(own, at('A1'))!))]).toEqual([[], []]);
  });
  test('inserted in a table have its formulas and names', () => {
    const from = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1, B2: '=A2*2', A3: 2, B3: '=A3*2' }, { tables: [table] })]);
    expect(cellsOf(first(from, insertLines(from, at('A3'), 'rows')))).toMatchObject({ B2: '=A2*2', B3: '=A3*2', B4: '=A4*2' });
    const wider = first(from, insertLines(from, at('B:B'), 'columns'));
    expect(wider.tables![0]!.columns.map(({ name }) => name)).toEqual(['a', 'Column1', 'b']);
    expect(cellsOf(wider)['B1']).toBe('Column1');
  });
});

describe('cells', () => {
  const book = workbook([sheet('S', { A1: 1, A2: 2, B1: 10, B2: '=A2', C2: '=SUM(A1:A2)' }, { merges: ['A4:A5'] })]);

  test('move down, with their merges and what refers to them', () => {
    const result = first(book, insertCells(book, at('A2:A3'), 'down'));
    expect(cellsOf(result)).toEqual({ A1: 1, A4: 2, B1: 10, B2: '=A4', C2: '=SUM(A1:A4)' });
    expect(result.merges).toEqual(['A6:A7']);
  });
  test('move to the right', () => {
    const moved = first(book, insertCells(book, at('A2'), 'right'));
    expect(cellsOf(moved)).toEqual({ A1: 1, B1: 10, B2: 2, C2: '=B2', D2: '=SUM(A1:A2)' });
  });
  test('go, and the others move up or to the left', () => {
    expect(cellsOf(first(book, deleteCells(book, at('A1'), 'up')))).toEqual({ A1: 2, B1: 10, B2: '=A1', C2: '=SUM(A1:A1)' });
    expect(cellsOf(first(book, deleteCells(book, at('A2'), 'left')))).toEqual({ A1: 1, B1: 10, A2: '=#REF!', B2: '=SUM(A1:A2)' });
  });
  test('do not tear merged cells or tables apart', () => {
    const wide = workbook([sheet('S', { A1: 1 }, { merges: ['A3:B3'] })]);
    const tables = workbook([sheet('S', { A5: 'a', B5: 'b' }, { tables: [{ ...table, range: 'A5:B7' }] })]);
    expect(insertCells(wide, at('A1'), 'down').ops).toEqual([]);
    expect(insertCells(tables, at('A1'), 'down').ops).toEqual([]);
    expect(first(tables, insertCells(tables, at('A1:B1'), 'down')).tables![0]!.range).toBe('A6:B8');
  });
  test('push the content of a whole row that is merged, and with it where that begins', () => {
    const rows = workbook([sheet('S', { A1: 1 }, { merges: ['1:1', '3:3'] })]), { merges, grid } = first(rows, insertCells(rows, at('A1'), 'right'));
    expect([merges, grid.cell(0, 1)?.value]).toEqual([['B1:XFD1', '3:3'], 1]);
  });
  test('do not push a table onto cells that are filtered', () => {
    const tables = workbook([sheet('S', { A1: 'a', B1: 'b' }, { tables: [table], filter: { range: 'C2:C5' } })]);
    expect(insertCells(tables, at('A1:A3'), 'right').ops).toEqual([]);
    expect(first(tables, insertCells(tables, at('A1:A5'), 'right')).tables![0]!.range).toBe('B1:C3');
  });
  test('in a table are whole rows of it', () => {
    const from = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1, B2: '=A2*2', A3: 2, B3: '=A3*2', C3: 'beside' }, { tables: [table] })]);
    const edit = insertCells(from, at('A3'), 'down'), result = first(from, edit);
    expect(cellsOf(result)).toEqual({ A1: 'a', B1: 'b', A2: 1, B2: '=A2*2', B3: '=A3*2', A4: 2, B4: '=A4*2', C3: 'beside' });
    expect(result.tables![0]!.range).toBe('A1:B4');
    expect(edit.selection.ranges).toBe('A3:B3');
  });
});

describe('merging', () => {
  const book = workbook([sheet('S', { B1: { value: 'x', format: bold }, A2: 2, B2: 3 })]);
  test('keeps the first content', () => {
    const result = after(book, mergeCells(book, at('A1:B2'))), { merges } = result.sheets[0]!;
    expect(merges).toEqual(['A1:B2']);
    expect(cellsOf(result.sheets[0]!)).toEqual({ A1: { value: 'x', format: bold } });
    expect(hasMerges(result, at('B2'))).toBe(true);
    expect(after(result, unmergeCells(result, at('B2:C9'))).sheets[0]!.merges).toEqual([]);
  });
  test('row by row', () => expect(first(book, mergeCells(book, at('A1:B2'), 'across')).merges).toEqual(['A1:B1', 'A2:B2']));
  test('one cell is not pasted under a merged one', () => {
    const merged = first(book, mergeCells(book, at('A1:B2'))), now = { ...book, sheets: [merged] };
    expect(paste(now, at('B2'), copy(now, at('D9'))!).ops).toEqual([]);
  });
  test('not twice', () => {
    for (const how of ['all', 'across'] as const) expect(mergeCells(book, at('D1:E2 E2:F3'), how).ops).toEqual([]);
  });
  test('takes in several older ones that are beside others in the list', () => {
    const merged = workbook([sheet('S', {}, { merges: ['G1:H1', 'A1:B1', 'A2:B2', 'A3:B3'] })]);
    expect(first(merged, mergeCells(merged, at('A1:C3'))).merges).toEqual(['G1:H1', 'A1:C3']);
  });
  test('takes in older merges, but no tables', () => {
    const old = workbook([sheet('S', {}, { merges: ['A1:B1', 'D1:E1'], tables: [{ ...table, range: 'G1:H2' }] })]);
    expect(first(old, mergeCells(old, at('A1:B2'))).merges).toEqual(['D1:E1', 'A1:B2']);
    expect(mergeCells(old, at('F1:G1')).ops).toEqual([]);
  });
});

describe('clearing', () => {
  const book = workbook([sheet('S', { A1: { value: 1, format: bold }, A2: 2 }, {
    merges: ['A1:B1'], links: [{ range: 'A1:A3', link: { url: 'u' } }], comments: [{ id: 'c', cell: 'A1', text: { blocks: [] } }],
    conditions: [{ ranges: 'A1:A9', priority: 1, rule: { type: 'formula', formulas: ['B1>$C$1'] } }],
  })]);
  test('contents leaves the look', () => {
    const result = first(book, clear(book, at('A1:A2')));
    expect(cellsOf(result)).toEqual({ A1: { format: bold } });
    expect(result.links!.map(({ range }) => range)).toEqual(['A3']);
  });
  test('the name of a column stays there', () => {
    const list = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1 }, { tables: [table] })]), result = first(list, clear(list, at('A1:A2')));
    expect(cellsOf(result)).toEqual({ A1: 'Column1', B1: 'b' });
    expect(result.tables![0]!.columns[0]).toEqual({ name: 'Column1' });
  });
  test('formats takes conditions off these cells, and the others go on with theirs', () => {
    const result = first(book, clear(book, at('A1:A2'), 'formats'));
    expect(cellsOf(result)).toEqual({ A1: 1, A2: 2 });
    expect(result).toMatchObject({ merges: [], conditions: [{ ranges: 'A3:A9', rule: { formulas: ['B3>$C$1'] } }] });
  });
  test('all', () => {
    expect(first(book, clear(book, at('A:B'), 'all'))).toMatchObject({ merges: [], links: [], comments: [], conditions: [] });
  });
  test('a blank cell in a formatted column can still look plain', () => {
    const grid = book.sheets[0]!.grid.edited({ columns: { format: bold }, at: 0, count: 1 });
    const column = workbook([{ ...book.sheets[0]!, grid }]);
    expect(cellsOf(first(column, clear(column, at('A2'), 'all')))['A2']).toEqual({ format: { style: 'Normal' } });
  });
});

test('links', () => {
  const book = workbook([sheet('S', { A1: 'x' })]), linked = after(book, setLink(book, at('A1:A2'), { anchor: 'S!B2' }));
  expect(linkAt(linked, at('A2'))?.link).toEqual({ anchor: 'S!B2' });
  expect(after(linked, setLink(linked, at('A2'), { url: 'u' })).sheets[0]!.links!.map(({ range }) => range)).toEqual(['A1', 'A2']);
  const without = after(linked, setLink(linked, at('A1:A2'), null));
  expect(without.sheets[0]!.links).toEqual([]);
  expect(cellsOf(without.sheets[0]!)).toEqual({ A1: 'x' });
});
