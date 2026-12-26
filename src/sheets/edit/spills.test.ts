import { expect, test } from 'vitest';
import type { Workbook } from '../model.ts';
import { Calculation } from '../formula/calculation.ts';
import { clear } from './clear.ts';
import { copy } from './clip.ts';
import { enterText } from './enter.ts';
import { replaceInCells } from './find.ts';
import { mergeCells } from './merges.ts';
import { moveCells } from './move.ts';
import { paste } from './paste.ts';
import type { SheetCommand } from './selection.ts';
import { deleteCells, deleteLines, insertCells, insertLines } from './structure.ts';
import { createTable } from './tables.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

// As Excel saves it: C1 spills, and C2 and C3 have its results. C5 was typed.
const FORMULA = { formula: 'A1:A3*2', array: 'C1:C3', dynamic: true, value: 2 }, bold = { font: { bold: true } };
const book = workbook([sheet('S', { A1: 1, A2: 2, A3: 3, C1: FORMULA, C2: { value: 4, format: bold }, C3: 6, C5: 'typed' })]);
const cells = (edit: SheetCommand, from: Workbook = book) => {
  const { A1: _1, A2: _2, A3: _3, ...rest } = cellsOf(after(from, edit).sheets[0]!);
  return rest;
};

test('what a formula spilled goes with it', () => {
  expect(cells(enterText(book, at('C1'), '7'))).toEqual({ C1: 7, C2: { format: bold }, C5: 'typed' });
  expect(cells(clear(book, at('C1'), 'contents'))).toEqual({ C2: { format: bold }, C5: 'typed' });
  expect(cells(deleteLines(book, at('1:1'), 'rows'))).toEqual({ C1: { format: bold }, C4: 'typed' });
  const moved = { formula: 'A1:A3*2', dynamic: true };
  expect(cells(moveCells(book, at('C1'), at('E1')))).toEqual({ C2: { format: bold }, C5: 'typed', E1: moved });
});

test('what is typed among it stays, and the formula begins anew', () => {
  const typed = after(book, enterText(book, at('C3'), '99')), { array: _, value: _value, ...anew } = FORMULA;
  expect(cellsOf(typed.sheets[0]!)).toMatchObject({ C1: anew, C2: { format: bold }, C3: 99 });
  const calculation = new Calculation(typed);
  calculation.calculate();
  expect([0, 1, 2].map((row) => calculation.value(0, row, 2))).toEqual([{ error: '#SPILL!' }, undefined, 99]);
  expect(cells(clear(typed, at('C1'), 'contents'), typed)).toEqual({ C2: { format: bold }, C3: 99, C5: 'typed' });
});

test('also if many cells are written at once, into a blank one among them', () => {
  const { array: _, value: _value, ...anew } = FORMULA, open = after(book, insertLines(book, at('2:2'), 'rows'));
  expect(cellsOf(open.sheets[0]!)['C1']).toHaveProperty('array', 'C1:C4');
  const table = cells(createTable(open, at('A2:H3'), { header: true }), open);
  expect(table).toMatchObject({ C1: { ...anew, formula: 'A1:A4*2' }, C2: 'Column3', C3: { format: bold }, C6: 'typed' });
  expect(table['C1']).not.toHaveProperty('array');
});

test('moved, pasted or merged without all of its cells it begins anew, and takes nothing for its results that was typed', () => {
  const { array: _, value: _value, ...anew } = FORMULA, typed = after(book, enterText(book, at('F2'), 'mine'));
  expect(cells(moveCells(typed, at('C1'), at('F1')), typed)).toEqual({ C2: { format: bold }, C5: 'typed', F1: anew, F2: 'mine' });
  expect(cells(moveCells(typed, at('C2'), at('F1')), typed)).toMatchObject({ C1: anew, F1: { format: bold }, F2: 'mine' });
  expect(cells(moveCells(book, at('C5'), at('C3')))).toEqual({ C1: anew, C2: { format: bold }, C3: 'typed' });
  const pasted = cells(paste(typed, at('F1'), copy(typed, at('C1'))!), typed);
  expect(pasted).toMatchObject({ C1: FORMULA, F1: { formula: 'D1:D3*2', dynamic: true }, F2: 'mine' });
  expect(pasted['F1']).not.toHaveProperty('array');
  expect(cells(mergeCells(book, at('B1:C2')))).toEqual({ B1: anew, C5: 'typed' });
  expect(cells(mergeCells(book, at('C2:D2')))).toEqual({ C1: anew, C2: { format: bold }, C5: 'typed' });
});

test('neither when cells are put in or taken out beside only some of its own', () => {
  const { array: _, value: _value, ...anew } = FORMULA, typed = { C5: 'typed' }, blank = { format: bold };
  expect(cells(insertCells(book, at('C2'), 'right'))).toEqual({ C1: anew, D2: blank, ...typed });
  expect(cells(insertCells(book, at('C1'), 'right'))).toEqual({ C2: blank, D1: anew, ...typed });
  expect(cells(deleteCells(book, at('B2'), 'left'))).toEqual({ B2: blank, C1: anew, ...typed });
  expect(cells(deleteCells(book, at('C1'), 'up'))).toEqual({ C1: blank, C4: 'typed' });
  expect(cells(deleteCells(book, at('B1:B3'), 'left'))).toMatchObject({ B1: { ...FORMULA, array: 'B1:B3' }, B3: 6 });
});

test('moved or copied as a whole it stays as it is', () => {
  const there = { F1: { ...FORMULA, array: 'F1:F3' }, F2: { value: 4, format: bold }, F3: 6 };
  expect(cells(moveCells(book, at('C1:C3'), at('F1')))).toEqual({ C5: 'typed', ...there });
  expect(cells(paste(book, at('F1'), copy(book, at('C2:C3'))!))).toMatchObject({ C1: FORMULA, F1: { value: 4, format: bold }, F2: 6 });
  const formula = { formula: 'D1:D3*2' }, copied = copy(book, at('C1:C3'))!;
  expect(cells(paste(book, at('F1'), copied))).toMatchObject({ C1: FORMULA, F1: formula, F2: { format: bold } });
});

test('replacing changes the formula, not its results', () => {
  const places = [{ sheet: 0, row: 0, column: 2 }, { sheet: 0, row: 2, column: 2 }], query = { text: /[26]/.source, regex: true };
  const { array: _, value: _value, ...anew } = FORMULA;
  expect(cells(replaceInCells(book, at('A1'), places, query, { text: '7' }))).toEqual({
    C1: { ...anew, formula: 'A1:A3*7' }, C2: { format: bold }, C5: 'typed',
  });
  expect(replaceInCells(book, at('A1'), places.slice(1), query, { text: '7' }).ops).toEqual([]);
});

test('other edits leave it alone', () => {
  expect(cells(enterText(book, at('C5'), 'x'))).toEqual({ C1: FORMULA, C2: { value: 4, format: bold }, C3: 6, C5: 'x' });
  expect(cells(clear(book, at('C1:C3'), 'formats'))).toMatchObject({ C1: FORMULA, C2: 4, C3: 6 });
  expect(cells(insertLines(book, at('5:5'), 'rows'))).toMatchObject({ C1: FORMULA, C3: 6, C6: 'typed' });
});

test('after rows have come, nothing of a formula that was replaced is back', () => {
  let now = book;
  const calculation = new Calculation(now);
  calculation.calculate();
  for (const command of [(from: Workbook) => enterText(from, at('C1'), '7'), (from: Workbook) => insertLines(from, at('5:5'), 'rows')]) {
    const { ops } = command(now);
    now = after(now, { ops, selection: at('A1') });
    calculation.update(now, ops);
    calculation.calculate();
  }
  expect([0, 1, 2].map((row) => calculation.value(0, row, 2))).toEqual([7, undefined, undefined]);
});
