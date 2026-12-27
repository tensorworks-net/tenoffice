import { describe, expect, test, vi } from 'vitest';
import { applyAll, type Op } from '../../core/document/op.ts';
import { carryOver } from '../../core/edit/carry-over.ts';
import { Presence } from '../../core/edit/presence.ts';
import { compare, rangesBetween } from '../../core/edit/versions.ts';
import { formatOf, internFormat } from '../format.ts';
import { gridOf, type GridEdit } from '../grid.ts';
import type { Sheet, SheetDrawing, Workbook } from '../model.ts';
import { parseCell } from '../refs.ts';
import { shiftReferences, type SheetEdit } from '../shift.ts';
import { editWorkbook, isSheetSelection, moveLines, SharedWorkbook, type SheetSelection } from './index.ts';
import { at, cellsOf, sheet, workbook, type Cells } from './testing.ts';

const people = (book: Workbook, count = 2) => Array.from({ length: count }, (_, i) => new SharedWorkbook(book, i + 1));
function sync(...copies: SharedWorkbook[]): Workbook {
  for (const from of copies) for (const to of copies) if (from !== to) to.merge(JSON.parse(JSON.stringify(from.changes(to.version))));
  for (const copy of copies) expect(plain(copy.document)).toEqual(plain(copies[0]!.document));
  return copies[0]!.document;
}
const plain = (book: Workbook): unknown => JSON.parse(JSON.stringify(book));
const cells = (book: Workbook, index = 0) => cellsOf(book.sheets[index]!);

const edit = (grid: GridEdit, index = 0): Op => ({ path: ['sheets', index, 'grid'], edit: grid });
const put = (values: Cells, index = 0): Op => edit({ cells: Object.entries(cellsOf(sheet('', values))).map(([at]) => {
  const { row, column } = parseCell(at)!;
  return [row, column, sheet('', values).grid.cell(row, column)!] as const;
}) }, index);
// Rows or columns, with everything that has to follow.
const structural = (book: Workbook, change: Extract<SheetEdit, { insert: unknown } | { delete: unknown }>, index = 0): Op[] =>
  [edit(change as GridEdit, index), ...shiftReferences(book, book.sheets[index]!.id, change)];

describe('cells', () => {
  test('undo keeps an explicitly visible empty row between two absent ones', () => {
    const grid = gridOf({ rows: [[1, 1, {}]] }), book = workbook([sheet('S', {}, { grid, defaults: { zeroHeight: true } })]);
    for (const op of [edit({ at: 0, count: 3, rows: { height: 25 } }), edit({ at: 0, count: 3, delete: 'rows' })]) {
      const [ann, bob] = people(book);
      ann!.commit([op]);
      sync(ann!, bob!);
      ann!.toggle([[ann!.client, 1, 1]], true);
      const back = sync(ann!, bob!).sheets[0]!.grid;
      expect([back.row(0), back.row(1)?.hidden, back.row(2)]).toEqual([undefined, false, undefined]);
      expect(back.rowInfos).toEqual(grid.rowInfos);
    }
  });

  test('a value lands in its cell whoever inserts rows and columns before it', () => {
    const [ann, bob] = people(workbook([sheet('S', { B2: 'x' })]));
    ann!.commit([edit({ insert: 'rows', at: 0, count: 2 }), edit({ insert: 'columns', at: 1, count: 1 })]);
    bob!.commit([put({ B2: 'y', C3: 'z' })]);
    expect(cells(sync(ann!, bob!))).toEqual({ C4: 'y', D5: 'z' });
  });

  test('what is written after sorting is with its row once that is undone, also for who hears of it all at once', () => {
    const [ann, bob] = people(workbook([sheet('S', { A1: 'a', A2: 'b' })])), row = (at: number) => ({ top: at, left: 0, bottom: at, right: 1 });
    const carried = [{ from: row(0), to: { row: 1, column: 0 } }, { from: row(1), to: { row: 0, column: 0 } }];
    ann!.commit([edit({ cells: [[0, 0, { value: 'b' }], [1, 0, { value: 'a' }]], carried })]);
    ann!.commit([put({ B1: '=C1*2' })]);
    expect(cells(ann!.document)).toEqual({ A1: 'b', A2: 'a', B1: '=C1*2' });
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: 'a', A2: 'b', B2: '=C2*2' });
  });

  test('rows and columns of several sheets that come and go at once', () => {
    const [ann, bob] = people(workbook([sheet('S', { B2: 'x' }), sheet('T', { B2: 'y' })]));
    ann!.commit([edit({ insert: 'rows', at: 0, count: 1 }), edit({ insert: 'rows', at: 0, count: 1 }, 1), edit({ insert: 'columns', at: 0, count: 1 })]);
    const both = sync(ann!, bob!);
    expect([cells(both), cells(both, 1)]).toEqual([{ C3: 'x' }, { B3: 'y' }]);
    ann!.toggle([[ann!.client, 1, 1]], true);
    const before = sync(ann!, bob!);
    expect([cells(before), cells(before, 1)]).toEqual([{ B2: 'x' }, { B2: 'y' }]);
  });

  test('all rows go but the first, after columns came in between', () => {
    const [ann, bob] = people(workbook([sheet('S', { A1: 'x', B2: 'y' })]));
    ann!.commit([edit({ insert: 'columns', at: 1, count: 1 }), edit({ insert: 'columns', at: 5, count: 1 })]);
    ann!.commit([edit({ delete: 'rows', at: 1, count: 2 ** 20 - 1 })]);
    bob!.commit([put({ B1: 'z' })]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: 'x', C1: 'z' });
  });

  test('content and format are apart', () => {
    const bold = { font: { bold: true } };
    const [ann, bob] = people(workbook([sheet('S', { A1: 1 })]));
    ann!.commit([put({ A1: { value: 1, format: bold } })]);
    bob!.commit([put({ A1: 2 })]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: { value: 2, format: bold } });
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: 2 });
    ann!.commit([put({ A1: { value: 2, format: { font: { italic: true } } } })]);
    bob!.commit([put({ A1: { value: 2, format: { number: '0.0' } } })]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: { value: 2, format: { font: { italic: true }, number: '0.0' } } });
  });

  test('a cell that is emptied after its row has come back stays empty when that is repeated', () => {
    const [me] = people(workbook([sheet('S', { A2: 1 })]));
    me!.commit([edit({ delete: 'rows', at: 1, count: 1 })]);
    me!.toggle([[me!.client, 1, 1]], true);
    me!.commit([edit({ cells: [[1, 0, null]] })]);
    me!.toggle([[me!.client, 1, 1]], false);
    me!.toggle([[me!.client, 1, 1]], true);
    expect(cells(me!.document)).toEqual({});
  });

  test('a cell in a deleted row and a deleted column comes back with the last of them', () => {
    const [ann, bob] = people(workbook([sheet('S', { B2: 'x', C3: 'y' })]));
    ann!.commit([edit({ delete: 'rows', at: 1, count: 1 })]);
    bob!.commit([edit({ delete: 'columns', at: 1, count: 1 }), put({ B3: 'z' })]);
    expect(cells(sync(ann!, bob!))).toEqual({ B2: 'z' });
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ B3: 'z' });
    bob!.toggle([[bob!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ B2: 'x', C3: 'y' });
  });

  test('what someone writes in a row while it is deleted is there when it comes back', () => {
    const [ann, bob] = people(workbook([sheet('S', { A2: 1 })]));
    ann!.commit([edit({ delete: 'rows', at: 1, count: 1 })]);
    bob!.commit([put({ A2: 2, B2: 3 })]);
    expect(cells(sync(ann!, bob!))).toEqual({});
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ A2: 2, B2: 3 });
  });

  test('the last rows come back when there is room for them again', () => {
    const [ann, bob] = people(workbook([sheet('S', { A1048575: 'a', A1048576: 'b' })]));
    ann!.commit([edit({ rows: { height: 9 }, at: 1_048_575, count: 1 })]);
    ann!.commit([edit({ insert: 'rows', at: 5, count: 1 })]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1048576: 'a' });
    bob!.commit([edit({ delete: 'rows', at: 9, count: 1 })]);
    const [last] = [...sync(ann!, bob!).sheets[0]!.grid.rows()];
    expect(cells(bob!.document)).toEqual({ A1048575: 'a', A1048576: 'b' });
    expect(last).toEqual([1_048_575, 1, { height: 9 }]);
  });
});

test('the properties of rows merge, and new rows in a stretch get them', () => {
  const [ann, bob] = people(workbook([sheet('S')]));
  ann!.commit([edit({ rows: { height: 20 }, at: 0, count: 4 })]);
  bob!.commit([edit({ rows: { hidden: true }, at: 1, count: 1 }), edit({ insert: 'rows', at: 3, count: 1 })]);
  expect([...sync(ann!, bob!).sheets[0]!.grid.rows()]).toEqual([
    [0, 1, { height: 20 }], [1, 1, { height: 20, hidden: true }], [2, 3, { height: 20 }],
  ]);
  ann!.toggle([[ann!.client, 1, 1]], true);
  expect([...sync(ann!, bob!).sheets[0]!.grid.rows()]).toEqual([[1, 1, { hidden: true }]]);
});

describe('references', () => {
  test('a group of sparklines that loses its last columns moves together and can be undone', () => {
    const lines = ['B', 'C', 'D', 'XFC', 'XFD'].map((column) => ({ cell: column + '3', source: 'S!' + column + '1:' + column + '2' }));
    const book = workbook([sheet('S', {}, { sparklines: [{ type: 'line', lines, colors: {} }] })]);
    const [ann, bob] = people(book), ops = structural(book, { insert: 'columns', at: 1, count: 2 });
    const made = ann!.commit(ops);
    expect(plain(sync(ann!, bob!))).toEqual(plain(applyAll(book, ops)));
    expect(ann!.document.sheets[0]!.sparklines![0]!.lines.map(({ cell }) => cell)).toEqual(['D3', 'E3', 'F3']);
    ann!.toggle([[ann!.client, 1, made.changes.length]], true);
    expect(plain(sync(ann!, bob!))).toEqual(plain(book));
  });

  // In Excel 2021, cutting E and inserting it before D makes A1:XFC1 a whole row, even after E is gone.
  test('a range pushed to the edge while moving a column stays there', () => {
    const book = workbook([sheet('S', { E1: 5, A2: '=SUM(A1:XFC1)', A3: '=SUM(B1:XFD1)', A4: '=XFD1' })], {
      names: [{ name: '_xlnm.Print_Area', formula: 'S!$A$1:$XFC$1', sheet: 'S' }],
    });
    const [ann, bob] = people(book), { ops } = moveLines(book, at('E:E'), 'columns', 3);
    const alone = applyAll(book, ops);
    expect(alone.names[0]!.formula).toBe('S!$A$1:$XFD$1');
    expect(cells(alone)).toEqual({ D1: 5, A2: '=SUM(A1:XFD1)', A3: '=SUM(B1:XFD1)', A4: '=#REF!' });
    const made = ann!.commit(ops);
    expect(plain(sync(ann!, bob!))).toEqual(plain(alone));
    expect(plain(applyAll(book, made.ops))).toEqual(plain(alone));
    ann!.toggle([[ann!.client, 1, made.changes.length]], true);
    expect(plain(sync(ann!, bob!))).toEqual(plain(book));
  });

  test('deleting a row leaves the end of an open range at the last row', () => {
    const book = workbook([sheet('S'), sheet('T', {
      B1: '=SUM(S!B2:B1048576)', B2: '=SUM(S!B1048576:B1048576)', B3: '=S!B1048576', B4: '=SUM(S!B1048576:B2)',
    })]);
    const [ann, bob] = people(book), ops = structural(book, { delete: 'rows', at: 3, count: 1 });
    const alone = applyAll(book, ops);
    expect(cells(alone, 1)).toEqual({
      B1: '=SUM(S!B2:B1048576)', B2: '=SUM(S!B1048575:B1048576)', B3: '=S!B1048575', B4: '=SUM(S!B1048576:B2)',
    });
    ann!.commit(ops);
    expect(plain(sync(ann!, bob!))).toEqual(plain(alone));
  });

  test('an end at the edge does not make another reference in the same formula forget a deleted row', () => {
    const [ann, bob] = people(workbook([sheet('S', { A1: '=SUM(B1:XFD1)+B2' })]));
    ann!.commit(structural(ann!.document, { delete: 'rows', at: 1, count: 1 }));
    sync(ann!, bob!);
    bob!.commit(structural(bob!.document, { delete: 'columns', at: 3, count: 1 }));
    expect(cells(sync(ann!, bob!))).toEqual({ A1: '=SUM(B1:XFD1)+#REF!' });
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: '=SUM(B1:XFD1)+B2' });
  });

  test('what became a whole row by growing or losing a column stays whole at either end', () => {
    const book = workbook([sheet('S', {}, { conditions: [{ ranges: 'A1:XFC1', priority: 1, rule: { type: 'duplicates' } }] }),
      sheet('T', { A1: '=SUM(S!A1:XFC1)', A2: '=SUM(S!XFD1:B1)' })]);
    for (const change of [{ insert: 'columns', at: 1, count: 1 }, { delete: 'columns', at: 0, count: 1 }] as const) {
      const me = new SharedWorkbook(book, 1);
      me.commit(structural(book, change));
      const first = structural(me.document, { insert: 'columns', at: 0, count: 1 });
      const alone = applyAll(me.document, first);
      me.commit(first);
      expect(plain(me.document)).toEqual(plain(alone));
    }
  });

  test('follow rows that others insert', () => {
    const [ann, bob] = people(workbook([sheet('S', { A1: '=A5+$B$5' })]));
    ann!.commit(structural(ann!.document, { insert: 'rows', at: 2, count: 1 }));
    bob!.commit([put({ A2: '=A5*2' })]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: '=A6+$B$6', A2: '=A6*2' });
  });

  test('to a row that someone has inserted are understood by all', () => {
    const [ann, bob] = people(workbook([sheet('S', { A5: 5 })]));
    ann!.commit(structural(ann!.document, { insert: 'rows', at: 2, count: 1 }));
    ann!.commit([put({ B1: '=SUM(A3:A6)' })]);
    bob!.commit(structural(bob!.document, { insert: 'rows', at: 0, count: 1 }));
    expect(cells(sync(ann!, bob!))).toEqual({ A7: 5, B2: '=SUM(A4:A7)' });
  });

  test('remember what they lost', () => {
    const [ann, bob] = people(workbook([sheet('S', { B1: '=SUM(A5:A10)', B2: '=A10' })]));
    ann!.commit(structural(ann!.document, { delete: 'rows', at: 9, count: 1 }));
    expect(cells(sync(ann!, bob!))).toEqual({ B1: '=SUM(A5:A9)', B2: '=#REF!' });
    bob!.commit(structural(bob!.document, { insert: 'rows', at: 6, count: 2 }));
    expect(cells(sync(ann!, bob!))).toEqual({ B1: '=SUM(A5:A11)', B2: '=#REF!' });
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ B1: '=SUM(A5:A12)', B2: '=A12' });
  });

  // The new row stands before the one that is gone, which is still the end of the range for all, and is not in the range for all that.
  test('have no part of rows that come in where their end is gone', () => {
    const own = { B1: '=SUM(A1:A4)', B2: '=SUM(A4:A6)+A1', B3: '=SUM($A$2:A4,A4:A6)' };
    const [ann, bob] = people(workbook([sheet('S', own, { conditions: [{ ranges: 'A1:A4', rule: { type: 'duplicates' }, priority: 1 }] })], {
      names: [{ name: 'n', formula: 'S!$A$1:$A$4' }],
    }));
    const seen = (): unknown[] => [cells(sync(ann!, bob!)), ann!.document.names![0]!.formula, ann!.document.sheets[0]!.conditions![0]!.ranges];
    ann!.commit(structural(ann!.document, { delete: 'rows', at: 3, count: 1 }));
    expect(seen()).toEqual([{ B1: '=SUM(A1:A3)', B2: '=SUM(A4:A5)+A1', B3: '=SUM($A$2:A3,A4:A5)' }, 'S!$A$1:$A$3', 'A1:A3']);
    bob!.commit(structural(bob!.document, { insert: 'rows', at: 3, count: 2 }));
    expect(seen()).toEqual([{ B1: '=SUM(A1:A3)', B2: '=SUM(A6:A7)+A1', B3: '=SUM($A$2:A3,A6:A7)' }, 'S!$A$1:$A$3', 'A1:A3']);
    ann!.toggle([[ann!.client, 1, 1]], true); // the row is there again, and all go up to it as before
    expect(seen()).toEqual([{ B1: '=SUM(A1:A6)', B2: '=SUM(A6:A8)+A1', B3: '=SUM($A$2:A6,A6:A8)' }, 'S!$A$1:$A$6', 'A1:A6']);
    bob!.toggle([[bob!.client, 1, 1]], true);
    expect(seen()).toEqual([own, 'S!$A$1:$A$4', 'A1:A4']);
  });

  test('that end in a row whose coming was undone have no part of the next one that comes there', () => {
    const [ann, bob] = people(workbook([sheet('S', {}), sheet('T', {})]));
    const { changes: [come] } = ann!.commit(structural(ann!.document, { insert: 'rows', at: 5, count: 1 }));
    ann!.commit([put({ C1: '=SUM(S!F4:G6)+1' }, 1)]);
    ann!.toggle([[ann!.client, come!.seq, 1]], true);
    expect(cells(sync(ann!, bob!), 1)).toEqual({ C1: '=SUM(S!F4:G5)+1' });
    bob!.commit(structural(bob!.document, { insert: 'rows', at: 5, count: 3 }));
    expect(cells(sync(ann!, bob!), 1)).toEqual({ C1: '=SUM(S!F4:G5)+1' });
  });

  test('without formulas in the sheet, a name has no part of such rows either', () => {
    const [me] = people(workbook([sheet('S', { A1: 1 })], { names: [{ name: 'n', formula: 'S!$A$1:$A$4' }] }));
    me!.commit(structural(me!.document, { delete: 'rows', at: 3, count: 1 }));
    me!.commit(structural(me!.document, { insert: 'rows', at: 3, count: 1 }));
    expect(me!.document.names).toEqual([{ name: 'n', formula: 'S!$A$1:$A$3' }]);
    me!.commit([edit({ insert: 'rows', at: 0, count: 1 })]); // nothing is said of references: they follow all the same
    expect(me!.document.names).toEqual([{ name: 'n', formula: 'S!$A$2:$A$4' }]);
  });

  test('survive that their cell is formatted while they are incomplete', () => {
    const [me] = people(workbook([sheet('S', { B1: '=A9' })]));
    me!.commit(structural(me!.document, { delete: 'rows', at: 8, count: 1 }));
    me!.commit([put({ B1: { formula: '#REF!', format: { locked: false } } })]);
    me!.toggle([[me!.client, 1, 1]], true);
    expect(cells(me!.document)).toEqual({ B1: { formula: 'A9', format: { locked: false } } });
  });

  test('follow a sheet that is renamed, moved, deleted and brought back', () => {
    const [ann, bob] = people(workbook([sheet('S', { A1: '=T!B2+1' }), sheet('T'), sheet('U')]));
    ann!.commit([{ path: ['sheets', 1, 'name'], set: 'New one' }]);
    bob!.commit([put({ A2: '=T!C3' }), { path: ['sheets'], move: 1, count: 1, to: 2 }]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: "='New one'!B2+1", A2: "='New one'!C3" });
    bob!.commit([{ path: ['sheets'], at: 2, remove: 1, insert: [] }]);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: '=#REF!B2+1', A2: '=#REF!C3' });
    bob!.toggle([[bob!.client, 2, 1]], true);
    expect(cells(sync(ann!, bob!))).toEqual({ A1: "='New one'!B2+1", A2: "='New one'!C3" });
  });

  test('mean the sheet that has the name when they are written', () => {
    const [ann, bob] = people(workbook([sheet('S'), sheet('T', { A1: 'old' })]));
    ann!.commit([
      { path: ['sheets', 1, 'name'], set: 'Old' },
      { path: ['sheets'], at: 2, remove: 0, insert: [sheet('T', { A1: 'new', B1: '=T!A1' }, { id: 'T2' })] },
    ]);
    ann!.commit([put({ A1: '=T!A1', A2: '=Old!A1' })]);
    sync(ann!, bob!);
    bob!.commit(structural(bob!.document, { insert: 'rows', at: 0, count: 1 }, 2));
    const book = sync(ann!, bob!);
    expect(cells(book)).toEqual({ A1: '=T!A2', A2: '=Old!A1' });
    expect(cells(book, 2)).toEqual({ A2: 'new', B2: '=T!A2' });
  });
});

test('what has come and gone before someone hears of it still counts', () => {
  const [ann, bob] = people(workbook([sheet('S', { A3: 3 })]));
  ann!.commit([edit({ insert: 'rows', at: 2, count: 1 }), put({ A3: 'new' })]);
  ann!.commit([put({ B1: '=A3+A4' })]);
  ann!.toggle([[ann!.client, 1, 1]], true);
  expect(cells(sync(ann!, bob!))).toEqual({ A3: 3, B1: '=#REF!+A3' });
});

test('a reference across sheets ends where a deleted sheet would be, wherever that is moved', () => {
  const [ann, bob] = people(workbook([
    sheet('One'), sheet('Two'), sheet('Three'), sheet('Four'), sheet('Five', { A1: '=SUM(Two:Four!A1)' }),
  ]));
  ann!.commit([{ path: ['sheets'], at: 3, remove: 1, insert: [] }]);
  expect(cells(ann!.document, 3)).toEqual({ A1: '=SUM(Two:Three!A1)' });
  bob!.commit([{ path: ['sheets'], move: 3, count: 1, to: 0 }]);
  expect(cells(sync(ann!, bob!), 3)).toEqual({ A1: '=SUM(One:Two!A1)' });
  bob!.toggle([[bob!.client, 1, 1]], true);
  expect(cells(sync(ann!, bob!), 3)).toEqual({ A1: '=SUM(Two:Three!A1)' });
});

test('of two sheets beside each other that a reference spans, the one that stays is left', () => {
  for (const gone of [0, 1]) {
    const [me] = people(workbook([sheet('One'), sheet('Two'), sheet('Three', { A1: '=SUM(One:Two!A1)', A2: '=SUM(Two:One!A1)' })]));
    me!.commit([{ path: ['sheets'], at: gone, remove: 1, insert: [] }]);
    const left = ['Two', 'One'][gone];
    expect(cells(me!.document, 1)).toEqual({ A1: `=SUM(${left}!A1)`, A2: `=SUM(${left}!A1)` });
  }
});

test('two sheets that get the same name at once are told apart', () => {
  const [ann, bob] = people(workbook([sheet('S')]));
  ann!.commit([{ path: ['sheets'], at: 1, remove: 0, insert: [sheet('New')] }]);
  bob!.commit([{ path: ['sheets'], at: 1, remove: 0, insert: [sheet('new')] }]);
  expect(sync(ann!, bob!).sheets.map(({ name }) => name).sort()).toEqual(['New', 'S', 'new (2)']);
  ann!.toggle([[ann!.client, 1, 1]], true);
  expect(sync(ann!, bob!).sheets.map(({ name }) => name)).toEqual(['S', 'new']);
});

test('a name that several sheets have is that of the oldest, first of all of the one that had it in the beginning', () => {
  const [ann, bob] = people(workbook([sheet('S'), sheet('T')])), names = (book: Workbook) => book.sheets.map(({ name }) => name);
  bob!.commit([{ path: ['sheets'], at: 2, remove: 0, insert: [sheet('New')] }]);
  ann!.commit([put({ A1: 1, A2: 2, A3: 3 })]);
  ann!.commit([{ path: ['sheets'], at: 0, remove: 0, insert: [sheet('New')] }]);
  expect(names(sync(ann!, bob!))).toEqual(['New (2)', 'S', 'T', 'New']);
  ann!.commit([{ path: ['sheets', 1, 'name'], set: 'T' }]);
  expect(names(sync(ann!, bob!))).toEqual(['New (2)', 'T (2)', 'T', 'New']);
});

test('conditions count from their first cell, merges and names follow', () => {
  const more: Partial<Sheet> = {
    merges: ['A5:B6'],
    conditions: [{ ranges: 'A5:A9', priority: 1, rule: { type: 'formula', formulas: ['B5>$C$5'] } }],
  };
  const [ann, bob] = people(workbook([sheet('S', {}, more)], { names: [{ name: 'n', formula: 'S!$A$5+S!A5' }] }));
  bob!.commit([{ path: ['sheets', 0, 'conditions', 0, 'ranges'], set: 'A3:A9' }]);
  ann!.commit(structural(ann!.document, { insert: 'rows', at: 3, count: 1 }));
  const book = sync(ann!, bob!);
  expect(book.sheets[0]).toMatchObject({ merges: ['A6:B7'], conditions: [{ ranges: 'A3:A10', rule: { formulas: ['B5>$C$6'] } }] });
  expect(book.names[0]!.formula).toBe('S!$A$6+S!A5');
});

test('a condition whose cells are all gone has them again when they come back', () => {
  const condition = { ranges: 'B2', priority: 1, rule: { type: 'formula', formulas: ['A1>$C$1'] } } as const;
  const [ann, bob] = people(workbook([sheet('S', {}, { conditions: [condition] })]));
  ann!.commit([edit({ delete: 'rows', at: 1, count: 1 })]);
  expect(ann!.document.sheets[0]!.conditions).toMatchObject([{ ranges: '#REF!', rule: { formulas: ['#REF!>$C$1'] } }]);
  bob!.commit([edit({ insert: 'rows', at: 0, count: 1 })]);
  ann!.toggle([[ann!.client, 1, 1]], true);
  expect(sync(ann!, bob!).sheets[0]!.conditions).toMatchObject([{ ranges: 'B3', rule: { formulas: ['A2>$C$2'] } }]);
});

test('a condition that looks above the first row does so again where there is something above', () => {
  const [ann] = people(workbook([sheet('S', {}, { conditions: [{ ranges: 'B2:C3', priority: 1, rule: { type: 'formula', formulas: ['A1>$A$2'] } }] })]));
  const conditions = (): unknown => ann!.document.sheets[0]!.conditions;
  ann!.commit([edit({ delete: 'rows', at: 0, count: 1 })]);
  expect(conditions()).toMatchObject([{ ranges: 'B1:C2', rule: { formulas: ['#REF!>$A$1'] } }]);
  ann!.commit([edit({ insert: 'rows', at: 0, count: 2 })]);
  expect(conditions()).toMatchObject([{ ranges: 'B3:C4', rule: { formulas: ['A2>$A$3'] } }]);
});

test('pictures and notes that keep their size do so when rows come in below their beginning', () => {
  const anchor = (from: string, to: string) => ({ from: { cell: from, dx: 0, dy: 0 }, to: { cell: to, dx: 0, dy: 0 } });
  const picture = (move: SheetDrawing['move']): SheetDrawing =>
    ({ anchor: anchor('A2', 'C5'), drawing: { type: 'shape' } as never, ...(move && { move }) });
  const [ann, bob] = people(workbook([sheet('S', {}, {
    drawings: [picture(undefined), picture('oneCell'), picture('absolute')],
    comments: [{ id: 'c', cell: 'A2', text: { blocks: [] }, box: anchor('B2', 'C5') }],
  })]));
  const places = ({ sheets: [{ drawings = [], comments = [] } = sheet('')] }: Workbook): string[] =>
    [...drawings.map((item) => item.anchor), comments[0]!.box!].map((one) => ('to' in one ? `${one.from.cell}:${one.to.cell}` : ''));
  ann!.commit([edit({ insert: 'rows', at: 2, count: 2 })]);
  expect(places(sync(ann!, bob!))).toEqual(['A2:C7', 'A2:C5', 'A2:C5', 'B2:C5']);
  bob!.commit([edit({ insert: 'rows', at: 0, count: 1 })]);
  expect(places(sync(ann!, bob!))).toEqual(['A3:C8', 'A3:C6', 'A2:C5', 'B3:C6']);
  ann!.commit([
    { path: ['sheets', 0, 'drawings', 1, 'move'], set: undefined },
    { path: ['sheets', 0, 'drawings', 0, 'move'], set: 'absolute' },
    { path: ['sheets', 0, 'drawings', 2, 'move'], set: 'oneCell' },
  ]);
  expect(places(sync(ann!, bob!))).toEqual(['A3:C8', 'A3:C6', 'A2:C5', 'B3:C6']);
  bob!.commit([edit({ delete: 'rows', at: 3, count: 1 })]);
  expect(places(sync(ann!, bob!))).toEqual(['A3:C8', 'A3:C5', 'A2:C5', 'B3:C6']);
});

test('an empty cell that does not look like its column stays so, whichever way that is said', () => {
  const bold = internFormat({ font: { bold: true } }), [ann, bob] = people(workbook([sheet('S')]));
  ann!.commit([edit({ columns: { format: bold }, at: 0, count: 1 }), edit({ cells: [[1, 0, { format: {} }]] })]);
  const { grid } = sync(ann!, bob!).sheets[0]!;
  expect([formatOf({ grid }, 0, 0), formatOf({ grid }, 1, 0)?.font]).toEqual([bold, undefined]);
});

test('whole columns stay whole, and what only ends at the edge does not become whole', () => {
  const [me] = people(workbook([sheet('S', {}, { conditions: [{ ranges: 'A:A 2:3', priority: 1, rule: { type: 'duplicates' } }] })]));
  me!.commit([edit({ insert: 'rows', at: 0, count: 1 }), edit({ delete: 'rows', at: 5, count: 1 })]);
  expect(me!.document.sheets[0]!.conditions![0]!.ranges).toBe('A:A 3:4');
  me!.commit([put({ C1: '=SUM(B2:B1048576)' })]);
  expect(cells(me!.document)).toEqual({ C1: '=SUM(B2:B1048576)' });
});

test('rows that come and go are told as that, without those at the end that make room for them', () => {
  const [ann, bob] = people(workbook([sheet('S')])), insert = edit({ insert: 'rows', at: 2, count: 2 });
  expect(ann!.commit([insert]).ops).toEqual([insert]);
  expect(bob!.merge(ann!.changes()).ops).toEqual([insert]);
  const gone = edit({ delete: 'rows', at: 2, count: 2 });
  expect(ann!.toggle([[ann!.client, 1, 1]], true).ops).toEqual([gone]);
  expect(bob!.merge(ann!.changes(bob!.version)).ops).toEqual([gone]);
});

test('of a complete command, only what does not follow by itself is sent', () => {
  const book = workbook(
    [sheet('S', { A1: '=A9+T!B1', B1: '=SUM(A1:A9)' }, { merges: ['C1:C9', 'A5:B5'] }), sheet('T', { A1: '=S!A5+S!A9' })],
    { names: [{ name: 'n', formula: 'S!$A$9' }] },
  );
  const [me] = people(book);
  const inserted = me!.commit(structural(book, { insert: 'rows', at: 2, count: 1 })).changes[0]!;
  expect(inserted.ops).toEqual([expect.objectContaining({ add: 1 })]);
  const deleted = me!.commit(structural(me!.document, { delete: 'rows', at: 5, count: 1 })).changes[0]!;
  expect(deleted.ops).toHaveLength(3); // what was in the row, the row, and the merge that is gone
});

test('rows that went at several places in one edit come back each to its own', () => {
  const book = workbook([sheet('S', { A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, A6: 6 })]), [ann, bob] = people(book);
  const { changes: [change], ops } = ann!.commit([edit({ delete: 'rows', stretches: [[1, 1], [3, 2]] })]);
  expect([change!.ops.length, ops.length, cells(ann!.document)]).toEqual([2, 1, { A1: 1, A2: 3, A3: 6 }]);
  bob!.commit([edit({ insert: 'rows', at: 3, count: 1 })]);
  ann!.merge(bob!.changes());
  const before = ann!.document, { ops: undone } = ann!.toggle([[ann!.client, change!.seq, 1]], true);
  expect(cells(ann!.document)).toEqual({ A1: 1, A2: 2, A3: 3, A5: 4, A6: 5, A7: 6 });
  expect(cells(applyAll(before, undone))).toEqual(cells(ann!.document));
});

test('the selection stays on its cells', () => {
  const book = workbook([sheet('S')]);
  const ann = editWorkbook<unknown>(book, { client: 1 }), bob = editWorkbook<unknown>(book, { client: 2 });
  ann.selection = { path: ['sheets', 0], ranges: 'B2:B5 D9', active: 'B2' };
  bob.apply(structural(book, { insert: 'rows', at: 2, count: 1 }));
  bob.apply({ path: ['sheets'], at: 0, remove: 0, insert: [sheet('T')] });
  ann.merge(bob.changes());
  expect(ann.selection).toEqual({ path: ['sheets', 1], ranges: 'B2:B6 D10', active: 'B2' });
  bob.apply({ path: ['sheets', 1, 'grid'], edit: { delete: 'rows', at: 0, count: 6 } });
  ann.merge(bob.changes(ann.version));
  expect(ann.selection).toEqual({ path: ['sheets', 1], ranges: 'D4', active: 'B1' });
});

test('others see which cells one has selected, and a stranger cannot make them see anything else', async () => {
  const book = workbook([sheet('S')]), ann = editWorkbook<SheetSelection>(book, { client: 1 }), bob = editWorkbook<SheetSelection>(book, { client: 2 });
  const seen = new Presence(bob, { name: 'Bob', color: '#000000' }, () => {}, { isSelection: isSheetSelection }), who = { name: 'Ann', color: '#c2185b' };
  const shown = new Presence(ann, who, (sign) => seen.receive(sign), { every: 0 });
  ann.selection = { path: ['sheets', 0], ranges: 'B2:B5 D9', active: 'B2' };
  shown.update();
  await vi.waitFor(() => expect(seen.others[0]?.selection).toEqual(ann.selection));
  bob.apply(structural(book, { insert: 'rows', at: 2, count: 1 }));
  expect(seen.others[0]!.selection).toEqual({ path: ['sheets', 0], ranges: 'B2:B6 D10', active: 'B2' });

  const kept = bob.keep({ path: ['sheets', 0], ranges: 'A1', active: 'A1' }) as { readonly anchor: object; readonly rest: object };
  [{ ranges: 7 }, { ranges: 'x y' }, { active: '' }, { active: { a: 1 } }].forEach((wrong, i) => {
    seen.receive({ client: 5, time: i + 1, who, at: { anchor: { ...kept.anchor, ...wrong }, rest: { ...kept.rest, ...wrong } } });
  });
  expect(seen.others[1]).toEqual({ client: 5, ...who });
  shown.close();
  seen.close();
});

test('a document that is only typed in is the canonical one, and nothing is made for it', () => {
  const conditions = [{ ranges: 'A1:A5', priority: 1, rule: { type: 'formula', formulas: ['A9'] } }] as const;
  const book = workbook([sheet('S', { A1: '=A9' }, { conditions })]), [me] = people(book);
  me!.commit([put({ B1: 1 })]);
  expect(me!.document.sheets[0]!.conditions).toBe(conditions);
});

test('references that make no sense are #REF!', () => {
  const [ann, bob] = people(workbook([sheet('S', { A1: 1 }), sheet('T')]));
  ann!.commit(structural(ann!.document, { insert: 'rows', at: 0, count: 1 }));
  const marked = [
    '[', '{}', '[0]', '["/sheets#7",0,0,[0,0,0]]', '["@8.8",0]', '[0,0,0,["x",0,0]]', '[0,0,0,[[7,7],0,0]]',
    '[0,0,0,[-1,0,0]]', '[0,"/sheets#0",0,[0,0,0]]', '[0,0,0,[0,0,0]]',
  ];
  const formula = `\uffff${marked.map((json) => `\uffff${json}\ufffe`).join('+')}`;
  bob!.commit([put({ B1: 2 })]);
  const [change] = bob!.changes(), sent = JSON.parse(JSON.stringify(change).replace('{"value":2}', JSON.stringify({ formula })));
  ann!.merge([sent]);
  const texts = ['#REF!', '#REF!', '#REF!', '#REF!A1', '#REF!', '#REF!', '#REF!', '#REF!', '#REF!', 'A2'];
  expect(cellsOf(ann!.document.sheets[0]!)['B2']).toBe(`=${texts.join('+')}`);
  expect(() => ann!.commit([put({ C1: '=B2' })])).not.toThrow();
});

test('a condition that does not say where it is looks the same to all', () => {
  const rule = { type: 'formula', formulas: ['B5'] } as const;
  const conditions = [{ ranges: 'B4', priority: 1, rule }, { priority: 2, rule } as never];
  const [ann, bob] = people(workbook([sheet('S', {}, { conditions })]));
  ann!.commit([edit({ insert: 'rows', at: 0, count: 1 })]);
  ann!.commit([{ path: ['sheets', 0, 'conditions', 1, 'priority'], set: 3 }]);
  const after = sync(ann!, bob!).sheets[0]!.conditions!;
  expect(after.map((one) => ('formulas' in one.rule ? one.rule.formulas : []))).toEqual([['B6'], ['#REF!']]);
});

test('names that mean something in JavaScript mean nothing here', () => {
  const anchor = { from: { cell: 'A2', dx: 0, dy: 0 }, to: { cell: 'C5', dx: 0, dy: 0 } };
  const odd = { anchor, move: 'toString', drawing: { type: 'shape' } } as never;
  const [ann, bob] = people(workbook([sheet('S', {}, { drawings: [odd] })]));
  ann!.commit(structural(ann!.document, { insert: 'rows', at: 0, count: 1 }));
  const drawing = ['sheets', 0, 'drawings', 0];
  bob!.commit([
    { path: [...drawing, 'constructor'], set: { name: 'A2', valueOf: ['A2'] } },
    { path: ['sheets', 0, 'constructor'], set: { name: { text: 'A2' } } },
    { path: ['sheets', 0, 'constructor', 'name', 'text'], set: 'A3' },
  ]);
  const { drawings, ...rest } = sync(ann!, bob!).sheets[0]!;
  expect(drawings![0]).toMatchObject({ anchor: { from: { cell: 'A3' }, to: { cell: 'C6' } }, constructor: { name: 'A2' } });
  expect(rest).toMatchObject({ constructor: { name: { text: 'A3' } } });
});

describe('changes of strangers', () => {
  const cell = (parts: unknown): object => ({ object: '/sheets#0/grid', cells: [[[0, 0], [0, 0], parts]] });
  test.each<[string, object]>([
    ['something else instead of all sheets', { object: '', key: 'sheets', set: 5 }],
    ['a sheet without a grid', { object: '/sheets', after: null, before: [0, 0], insert: [{ id: 'x', name: 'X' }] }],
    ['a sheet with cells outside of it', {
      object: '/sheets', after: null, before: [0, 0], insert: [{ id: 'x', name: 'X', grid: { cells: [[-1, 0, {}]] } }],
    }],
    ['a format that is none', cell({ font: 5 })],
    ['a height that is none', { object: '/sheets#0/grid/rows', format: [[0, 0], [0, 0]], props: { height: 'x' } }],
    ['a grid that is none', { object: '/sheets#0', key: 'grid', set: {} }],
    ['the inside of a grid', { object: '/sheets#0/grid/used', key: 'top', set: 1 }],
    ['a name that is none', { object: '/sheets#0', key: 'name', set: 5 }],
    ['a formula that is none', cell({ content: { formula: 5 } })],
    ['a cell that is none', cell({ content: [1] })],
    ['a cell of a row after the last', { object: '/sheets#0/grid', cells: [[[0, 2 ** 40], [0, 0], { content: { value: 1 } }]] }],
    ['more rows that go elsewhere than anybody moves at once', { object: '/sheets#0/grid', carry: [[[0, 0, 200_000], [0, 0, 9], [0, 1, 200_000], [0, 0, 9]]] }],
    ['more rows than there can be', { object: '/sheets#0/grid/rows', after: null, before: [0, 0], add: 2 ** 40 }],
  ])('%s', (_, op) => {
    const book = workbook([sheet('S', { A1: 1 })]), [me] = people(book);
    const { ops, refused } = me!.merge([{ client: 9, seq: 1, after: {}, ops: [op as never] }]);
    expect([ops, refused]).toEqual([[], [{ change: expect.anything(), reason: expect.any(String) }]]);
    expect(me!.document).toBe(book);
  });
});

// Those that come up when others are deleted are there for somebody who has heard of that, so they have to be for all.
test('a cell of a row that has not come up yet waits, whoever hears of it', () => {
  const [ann, bob] = people(workbook([sheet('S', { A1: 1 })]));
  bob!.commit([edit({ columns: { width: 30 }, at: 0, count: 1 }), edit({ rows: { height: 30 }, at: 0, count: 1 })]);
  const change = { client: 9, seq: 1, after: {}, ops: [{ object: '/sheets#0/grid', cells: [[[0, 2 ** 20], [0, 2 ** 14], { content: { value: 7 } }]] }] };
  for (const one of [ann!, bob!]) expect(one.merge([change as never]).refused).toEqual([]);
  expect(cells(sync(ann!, bob!))).toEqual({ A1: 1 });
  ann!.commit([edit({ delete: 'rows', at: 5, count: 1 }), edit({ delete: 'columns', at: 5, count: 1 })]);
  expect(cells(sync(ann!, bob!))).toEqual({ A1: 1, XFD1048576: 7 });
});

test('nothing is put into a grid but by its own edits', () => {
  const book = workbook([sheet('S', { A1: 1 })]), [me] = people(book);
  expect(() => me!.commit([{ path: ['sheets', 0, 'grid', 'foo'], at: 0, remove: 0, insert: [1] }])).toThrow(TypeError);
  expect(me!.document.sheets[0]!.grid).toBe(book.sheets[0]!.grid);
});

test('who was away while the history was shortened brings over what they did, references too', () => {
  const book = workbook([sheet('S', { A1: '=A5', A5: 5 })]), epoch = 100;
  const [ann, bob] = [new SharedWorkbook(book, { client: 1, epoch }), new SharedWorkbook(book, { client: 2, epoch })];
  ann.commit(structural(book, { insert: 'rows', at: 0, count: 1 }));
  bob.commit([put({ B5: 7, C1: '=A5+B5' })]);
  const [now, fresh] = [3, 4].map((client) => new SharedWorkbook(ann.document, { client, epoch: 101 })) as [SharedWorkbook, SharedWorkbook];
  now.commit(structural(now.document, { insert: 'rows', at: 0, count: 1 }));
  const { changes, refused } = carryOver(bob.changes(), ann, fresh);
  expect(refused).toEqual([]);
  now.merge(changes);
  expect(cells(now.document)).toEqual({ A3: '=A7', A7: 5, B7: 7, C3: '=A7+B7' });
});

describe('versions', () => {
  test('what has changed since, by whom, in terms of the workbook that is shown', () => {
    const book = workbook([sheet('S', { A1: 1, B2: '=A1', C3: 'x' }), sheet('T', {})]), [ann, bob] = people(book);
    ann!.commit([put({ A2: 2 })]);
    sync(ann!, bob!);
    const { version, document } = ann!;
    ann!.commit(structural(ann!.document, { insert: 'rows', at: 0, count: 1 }));
    bob!.commit([put({ C3: 'y', B2: '=A1*2' })]);
    bob!.commit([edit({ cells: [[0, 0, { value: 1, format: internFormat({ font: { bold: true } }) }]] })]);
    bob!.commit([{ path: ['sheets', 1, 'name'], set: 'U' }]);
    sync(ann!, bob!);
    const then = ann!.at(version);
    expect(plain(then.document)).toEqual(plain(document));
    expect(cells(ann!.document)).toMatchObject({ B3: '=A2*2', C4: 'y' });
    const differences = compare(then, ann!), at = (row: number, column: number) => ({ path: ['sheets', 0, 'grid'], row, column });
    expect(differences).toHaveLength(5);
    expect(differences).toEqual(expect.arrayContaining([
      { kind: 'added', path: ['sheets', 0, 'grid', 'rows'], by: 1, at: 0, count: 1 },
      { kind: 'changed', path: ['sheets', 1, 'name'], by: 2, before: 'T' },
      { kind: 'cell', by: 2, parts: ['content'], ...at(3, 2), was: at(2, 2) },
      { kind: 'cell', by: 2, parts: ['content'], ...at(2, 1), was: at(1, 1) },
      { kind: 'cell', by: 2, parts: ['font'], ...at(1, 0), was: at(0, 0) },
    ]));
  });

  test('a workbook can be put back to how it was', () => {
    const [ann] = people(workbook([sheet('S', { A1: 1, B2: '=A1' }), sheet('T', { A1: '=S!A1' })]), 1), { version, document } = ann!;
    ann!.commit(structural(ann!.document, { delete: 'rows', at: 0, count: 1 }));
    ann!.commit([{ path: ['sheets', 0, 'name'], set: 'U' }, put({ A1: 5 }, 1)]);
    ann!.commit([{ path: ['sheets'], at: 0, remove: 1, insert: [] }]);
    ann!.toggle(rangesBetween(version, ann!.version), true);
    expect(plain(ann!.document)).toEqual(plain(document));
  });
});
