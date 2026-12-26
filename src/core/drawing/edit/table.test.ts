import { expect, test } from 'vitest';
import type { TableFrame } from '../model.ts';
import { dice, type Dice } from '../../../../test/dice.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { plainText, richText } from '../../text/text.ts';
import { Draft } from './draft.ts';
import { table as newTable } from './insert.ts';
import {
  blockOf, deleteColumns, deleteRows, distributeColumns, faultsOf, insertColumns, insertRows, isWhole, mergeCells, moveColumns, moveRows, repairTable, resizeColumn, resizeRow, selectCells,
  setCellBorders, setCellFill, setTableStyle, splitCell, unmergeCells, type CellSelection,
} from './table.ts';

type Doc = { readonly shapes: readonly TableFrame[] };
const frame = ['shapes', 0];
const cells = (top: number, left: number, bottom = top, right = left): CellSelection => selectCells(frame, { top, left, bottom, right });

// A table that says 'ab/cd', a letter to a cell.
function table(says: string): Doc {
  const letters = says.split('/').map((row) => [...row]);
  const made = newTable(letters.length, letters[0]!.length, { x: 0, y: 0, width: letters[0]!.length * 100, height: letters.length * 40 });
  return { shapes: [{ ...made, id: '1', table: { ...made.table, rows: made.table.rows.map((row, r) => ({ ...row, cells: letters[r]!.map((letter) => ({ text: richText(letter === ' ' ? '' : letter) })) })) } }] };
}
const run = (document: Doc, { ops }: Edit<unknown>): Doc => applyAll(document, ops);
const contentOf = (document: Doc) => document.shapes[0]!.table;
// Every cell by its text; what is covered by < (from the left), ^ (from above) or \.
const read = (document: Doc): string => contentOf(document).rows.map(({ cells: row }) => row.map(({ text, merged }) =>
  (merged === 'across' ? '<' : merged === 'down' ? '^' : merged === 'both' ? '\\' : plainText(text).replaceAll('\n', '+') || '.')).join('')).join('/');
const sound = (document: Doc): Doc => {
  expect([...faultsOf(contentOf(document))]).toEqual([]);
  const { frame: at, table: { columns, rows } } = document.shapes[0]!;
  expect(at!.width).toBeCloseTo(columns.reduce((sum, { width }) => sum + width, 0), 2);
  expect(at!.height).toBeCloseTo(rows.reduce((sum, { height }) => sum + height, 0), 2);
  return document;
};
const check = (document: Doc, edit: Edit<unknown>): string => read(sound(run(document, edit)));

test('rows and columns come in beside the selection, as many as are selected, and are selected', () => {
  const document = table('ab/cd');
  expect(check(document, insertRows(document, cells(0, 0), 'above'))).toBe('../ab/cd');
  expect(check(document, insertRows(document, cells(0, 0, 1, 0), 'below'))).toBe('ab/cd/../..');
  expect(check(document, insertColumns(document, cells(0, 1), 'before'))).toBe('a.b/c.d');
  expect(check(document, insertColumns(document, cells(0, 0, 0, 1), 'after'))).toBe('ab../cd..');
  expect(insertRows(document, cells(1, 0), 'below').selection).toEqual(cells(2, 0));
});

test('merged cells are one, with the text of all', () => {
  const document = table('abc/d f/ghi');
  const merged = run(document, mergeCells(document, cells(0, 0, 1, 1)));
  expect(read(sound(merged))).toBe('a+b+d<c/^\\f/ghi');
  expect(read(run(merged, unmergeCells(merged, cells(0, 0))))).toBe('a+b+d.c/..f/ghi');
  expect(blockOf(merged, cells(1, 1, 2, 1))).toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
  const empty = table('  /ab');
  expect(check(empty, mergeCells(empty, cells(0, 0, 1, 0)))).toBe('a./^b');
});

test('a row or column in the middle of a merged cell makes it larger, at its edge not', () => {
  const document = table('abc/def/ghi'), merged = run(document, mergeCells(document, cells(0, 0, 1, 1)));
  expect(check(merged, insertRows(merged, cells(1, 2), 'above'))).toBe('a+b+d+e<c/^\\./^\\f/ghi');
  expect(check(merged, insertRows(merged, cells(1, 2), 'below'))).toBe('a+b+d+e<c/^\\f/.../ghi');
  expect(check(merged, insertColumns(merged, cells(2, 1), 'before'))).toBe('a+b+d+e<<c/^\\\\f/g.hi');
});

test('deleting part of a merged cell leaves the rest, with its text', () => {
  const document = table('abc/def/ghi'), merged = run(document, mergeCells(document, cells(0, 0, 1, 1)));
  expect(check(merged, deleteRows(merged, cells(0, 2)))).toBe('a+b+d+e<f/ghi');
  expect(check(merged, deleteRows(merged, cells(1, 2)))).toBe('a+b+d+e<c/ghi');
  expect(check(merged, deleteColumns(merged, cells(2, 0)))).toBe('a+b+d+ec/^f/hi');
  expect(check(merged, deleteColumns(merged, cells(2, 0, 2, 1)))).toBe('c/f/i');
  expect(deleteRows(merged, cells(0, 0, 2, 0)).ops).toEqual([]);
  expect(isWhole(merged, cells(0, 0, 2, 0), 'rows')).toBe(true);
});

test('a cell is split without changing those around it', () => {
  const document = table('ab/cd');
  const split = run(document, splitCell(document, cells(0, 0), 2, 2));
  expect(read(sound(split))).toBe('a.b/..^/c<d');
  expect(document.shapes[0]!.frame).toEqual(split.shapes[0]!.frame);
  expect(contentOf(split).columns.map(({ width }) => width)).toEqual([50, 50, 100]);
  const wide = run(document, mergeCells(document, cells(0, 0, 0, 1)));
  expect(check(wide, splitCell(wide, cells(0, 0), 1, 2))).toBe('a+b./cd');
});

test('rows and columns move, but do not cut merged cells', () => {
  const document = table('ab/cd/ef');
  expect(check(document, moveRows(document, cells(0, 0), 3))).toBe('cd/ef/ab');
  expect(check(document, moveRows(document, cells(1, 0, 2, 0), 0))).toBe('cd/ef/ab');
  expect(check(document, moveColumns(document, cells(0, 1), 0))).toBe('ba/dc/fe');
  const merged = run(document, mergeCells(document, cells(0, 0, 1, 0)));
  expect(moveRows(merged, cells(2, 0), 1).ops).toEqual([]);
  expect(check(merged, moveRows(merged, cells(2, 0), 0))).toBe('ef/a+cb/^d');
});

test('the border between two columns gives to one what it takes from the other', () => {
  const document = table('abc');
  const widths = (edit: Edit<unknown>) => contentOf(sound(run(document, edit))).columns.map(({ width }) => width);
  expect(widths(resizeColumn(document, cells(0, 0), 0, 30))).toEqual([130, 70, 100]);
  expect(widths(resizeColumn(document, cells(0, 0), 0, 30, true))).toEqual([130, 100, 100]);
  expect(widths(resizeColumn(document, cells(0, 0), 2, -30))).toEqual([100, 100, 70]);
  expect(widths(resizeColumn(document, cells(0, 0), 0, 500))).toEqual([192.8, 7.2, 100]);
  const uneven = run(document, resizeColumn(document, cells(0, 0), 0, 30));
  expect(contentOf(run(uneven, distributeColumns(uneven, cells(0, 0, 0, 2)))).columns.map(({ width }) => width)).toEqual([100, 100, 100]);
  expect(run(document, resizeRow(document, cells(0, 0), 0, 10)).shapes[0]!.frame!.height).toBe(50);
});

test('borders go to both cells that share them', () => {
  const document = table('ab/cd'), line = { width: 2 };
  const borders = (which: Parameters<typeof setCellBorders>[2], selection = cells(0, 0)) =>
    contentOf(run(document, setCellBorders(document, selection, which, line))).rows.map(({ cells: row }) => row.map((cell) => Object.keys(cell.borders ?? {}).map((side) => side[0]).sort().join('')).join(' ')).join('/');
  expect(borders('right')).toBe('r l/ ');
  expect(borders('all')).toBe('blrt l/t ');
  expect(borders('inside', cells(0, 0, 1, 1))).toBe('br bl/rt lt');
  expect(borders('outside', cells(0, 0, 1, 1))).toBe('lt rt/bl br');
});

test('the style is set by its parts, and can be let through', () => {
  const document = table('ab'), filled = run(document, setCellFill(document, cells(0, 0), { type: 'none' }));
  const edit = setTableStyle(filled, { path: frame }, { style: '{X}', parts: { firstRow: false, lastRow: true } }, true);
  expect(contentOf(run(filled, edit))).toMatchObject({ style: '{X}', parts: { bandedRows: true, lastRow: true } });
  expect(contentOf(run(filled, edit)).parts).not.toHaveProperty('firstRow');
  expect(contentOf(run(filled, edit)).rows[0]!.cells[0]).not.toHaveProperty('fill');
  expect(contentOf(run(filled, setTableStyle(filled, { path: frame }, { style: null }))).style).toBe('{2D5ABB26-0587-4C30-8999-92F81FD0307C}'); // what files say for none
});

// ---- at random ----

const RUNS = Number(process.env['FUZZ'] ?? 50);

function randomEdit(document: Doc, roll: Dice): Edit<CellSelection> {
  const { rows, columns } = contentOf(document);
  const at = cells(roll(rows.length), roll(columns.length), roll(rows.length), roll(columns.length));
  const small = rows.length * columns.length < 60;
  const choices = [
    () => (small ? insertRows(document, at, roll(2) ? 'above' : 'below') : deleteRows(document, at)), () => (small ? insertColumns(document, at, roll(2) ? 'before' : 'after') : deleteColumns(document, at)),
    () => deleteRows(document, at), () => deleteColumns(document, at), () => mergeCells(document, at), () => mergeCells(document, at), () => unmergeCells(document, at),
    () => splitCell(document, at, 1 + roll(3), 1 + roll(3)), () => moveRows(document, at, roll(rows.length + 1)), () => moveColumns(document, at, roll(columns.length + 1)),
    () => resizeColumn(document, at, roll(columns.length), roll(60) - 30),
  ];
  return choices[roll(choices.length)]!();
}

test('whatever is done to a table, it stays one', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const roll = dice(seed);
    let document = table('abcd/efgh/ijkl');
    for (let step = 0; step < 15; step++) {
      const before = document, edit = randomEdit(document, roll);
      document = run(document, edit);
      const faults = [...faultsOf(contentOf(document))];
      if (faults.length) throw new Error(`seed ${seed}, step ${step}: ${read(before)} → ${read(document)}: ${faults[0]}`);
      expect(blockOf(document, edit.selection), `seed ${seed}, step ${step}: selection`).toBeDefined();
    }
    sound(document);
  }
});

test('what is wrong with a table is put right', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const roll = dice(seed);
    let document = table('abcd/efgh/ijkl');
    for (let step = 0; step < 4; step++) document = run(document, randomEdit(document, roll));
    const { rows } = contentOf(document), row = roll(rows.length);
    // As when someone adds a column while another adds a row, or two merge cells that overlap.
    const harm = roll(2) ? { path: [...frame, 'table', 'rows', row, 'cells'], at: 0, remove: roll(2), insert: roll(2) ? [{ text: richText('x') }] : [] }
      : { path: [...frame, 'table', 'rows', row, 'cells', 0, roll(2) ? 'rowSpan' : 'merged'], set: roll(2) ? 3 : 'down' };
    const harmed = applyAll(document, [harm]), draft = new Draft<unknown>(harmed);
    expect([...faultsOf(contentOf(run(harmed, randomEdit(harmed, roll))))], `seed ${seed}, changed further`).toEqual([]);
    repairTable(draft, frame);
    expect([...faultsOf(contentOf(draft.document as Doc))], `seed ${seed}`).toEqual([]);
    const again = new Draft<unknown>(draft.document);
    repairTable(again, frame);
    expect(again.ops).toEqual([]);
  }
});
