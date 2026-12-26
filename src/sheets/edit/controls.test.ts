import { expect, test } from 'vitest';
import type { SheetDrawing, Workbook } from '../model.ts';
import {
  changeName, deleteLines, duplicateSheet, editWorkbook, insertLines, moveCells, protectSheet, renameSheet, select, setControl, SharedWorkbook,
} from './index.ts';
import { after, at, sheet, workbook } from './testing.ts';

// A list on the first sheet: its cell, where its entries are.
const list = (link: string, range: string): SheetDrawing => ({
  anchor: { x: 0, y: 0, width: 90, height: 40 }, drawing: { type: 'shape', id: '1', geometry: { preset: 'rect' } },
  control: `<x14:formControlPr objectType="List" fmlaLink="${link}" fmlaRange="${range}" val="3" text="A2"/>`,
});
const book = (link = '$C$3', range = "'R&amp;D'!$A$2:$A$4") => workbook([
  sheet('S', { C3: 1 }, { drawings: [list(link, range)] }), sheet('R&D', { A2: 'a', A3: 'b', A4: 'c' }),
], { names: [{ name: 'Choice', formula: 'S!$C$3' }] });
const written = ({ sheets }: Workbook, index = 0): string[] => [...sheets[index]!.drawings![0]!.control!.matchAll(/fmla\w+="([^"]*)"/g)].map((found) => found[1]!);
const PATH = ['sheets', 0, 'drawings', 0];

test('the cells of a form control go along with rows, sheets, names and what is moved', () => {
  const start = book(), entries = "'R&amp;D'!$A$2:$A$4";
  expect(written(after(start, insertLines(start, at('A1'), 'rows')))).toEqual(['$C$4', entries]);
  expect(written(after(start, insertLines(start, select(1, 'A3'), 'rows')))).toEqual(['$C$3', "'R&amp;D'!$A$2:$A$5"]);
  expect(written(after(start, moveCells(start, at('C3'), at('E9'))))).toEqual(['$E$9', entries]);
  expect(written(after(start, renameSheet(start, select(1, 'A1'), 'a "b"')))).toEqual(['$C$3', "'a &quot;b&quot;'!$A$2:$A$4"]);
  expect(written(after(start, deleteLines(start, at('A3'), 'rows')))).toEqual(['#REF!', entries]);
  const named = book('Choice', 'S!$A$2:$A$4');
  expect(written(after(named, changeName(named, at('A1'), 0, { name: 'Chosen' })))).toEqual(['Chosen', 'S!$A$2:$A$4']);
  expect(written(after(named, duplicateSheet(named, at('A1'))), 1)).toEqual(['Choice', "'S (2)'!$A$2:$A$4"]);
});

test('also when others put rows in meanwhile, and a press goes to the cell where it is by then', () => {
  const start = book(), [ann, bob] = [1, 2].map((client) => new SharedWorkbook(start, client));
  ann!.commit(insertLines(start, at('A1'), 'rows').ops);
  bob!.commit(insertLines(start, at('A1'), 'columns').ops);
  bob!.commit(setControl(bob!.document, undefined, PATH, { value: 2 }).ops);
  bob!.commit(deleteLines(bob!.document, select(1, 'A4'), 'rows').ops);
  bob!.commit(insertLines(bob!.document, select(1, 'A4'), 'rows').ops);
  for (const [from, to] of [[ann!, bob!], [bob!, ann!]] as const) to.merge(JSON.parse(JSON.stringify(from.changes(to.version))));
  for (const { document } of [ann!, bob!]) {
    expect(written(document)).toEqual(['$D$4', "'R&amp;D'!$A$2:$A$3"]);
    expect(document.sheets[0]!.grid.cell(3, 3)?.value).toBe(2);
  }
});

test('a press is one step for the control and its cell, and nothing if that is protected', () => {
  const editor = editWorkbook(book());
  editor.apply(setControl(editor.document, undefined, PATH, { value: 2 }).ops);
  const seen = (): unknown[] => [editor.document.sheets[0]!.grid.cell(2, 2)?.value, /sel="(\d)"/.exec(editor.document.sheets[0]!.drawings![0]!.control!)?.[1]];
  expect(seen()).toEqual([2, '2']);
  editor.undo();
  expect(seen()).toEqual([1, undefined]);
  editor.apply(protectSheet(editor.document, at('A1'), []).ops);
  expect(setControl(editor.document, undefined, PATH, { value: 2 }).ops).toEqual([]);
});
