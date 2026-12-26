import { expect, test } from 'vitest';
import type { Editor } from '../../core/edit/editor.ts';
import type { Workbook } from '../model.ts';
import { deleteLines, editWorkbook, enterText, insertLines, moveLines, select, sortCells } from './index.ts';
import { cellsOf, sheet, workbook } from './testing.ts';

// A list of names and numbers, the second twice the first.
const row = (at: number, name: string, value: number) => ({ [`A${at}`]: name, [`B${at}`]: value, [`C${at}`]: `=B${at}*2` });
const LIST = workbook([sheet('List', { ...row(1, 'd', 1), ...row(2, 'c', 2), ...row(3, 'b', 3), ...row(4, 'a', 4) })]);
type Doing = (editor: Editor<Workbook>) => void;

const shown = ({ sheets: [list] }: Workbook): string => {
  const cells = cellsOf(list!), rows: string[] = [];
  for (let at = 1; at <= (list!.grid.used?.bottom ?? -1) + 1; at++) rows.push(['A', 'B', 'C'].map((column) => cells[`${column}${at}`] ?? '').join(' ').trim());
  return rows.join(', ');
};
// Ann has worked by herself, and comes back to the others.
function apart(hers: Doing, theirs: Doing, start = LIST) {
  const ann = editWorkbook(start, { client: 1 }), bob = editWorkbook(start, { client: 2 }), known = ann.version;
  hers(ann);
  theirs(bob);
  ann.merge(bob.changes(ann.version));
  const merged = shown(ann.document);
  ann.reunite(known);
  bob.merge(ann.changes(bob.version));
  expect(shown(bob.document)).toBe(shown(ann.document));
  return { ann, merged, now: shown(ann.document) };
}
const all = (...doings: readonly Doing[]): Doing => (editor) => doings.forEach((doing) => doing(editor));
const adds = (at: number, name: string, value: number): Doing => (editor) =>
  [name, String(value), `=B${at}*2`].forEach((text, i) => editor.apply(enterText(editor.document, select(0, `${'ABC'[i]}${at}`), text).ops));
const deletes = (at: number): Doing => (editor) => editor.apply(deleteLines(editor.document, select(0, `${at}:${at}`), 'rows').ops);
const moves = (at: number, to: number): Doing => (editor) => editor.apply(moveLines(editor.document, select(0, `${at}:${at}`), 'rows', to - 1).ops);
const sorts: Doing = (editor) => editor.apply(sortCells(editor.document, select(0, 'A1:C4'), [{ at: 0 }]).ops);

test('what both have added to a list is there, first theirs', () => {
  const { ann, merged, now } = apart(all(adds(5, 'ann', 5), adds(6, 'ann2', 6)), all(adds(5, 'bob', 7), adds(6, 'bob2', 8), adds(7, 'bob3', 9)));
  expect(merged).toBe('d 1 =B1*2, c 2 =B2*2, b 3 =B3*2, a 4 =B4*2, bob 7 =B5*2, bob2 8 =B6*2, bob3 9 =B7*2');
  expect(now).toBe(`${merged}, ann 5 =B8*2, ann2 6 =B9*2`);
  ann.undo();
  expect(shown(ann.document)).toBe(merged);
});

test('also if one of them has deleted theirs', () => {
  expect(apart(adds(5, 'ann', 5), all(adds(5, 'bob', 7), deletes(5))).now).toBe('d 1 =B1*2, c 2 =B2*2, b 3 =B3*2, a 4 =B4*2, ann 5 =B5*2');
  expect(apart(all(adds(5, 'ann', 5), deletes(5)), adds(5, 'bob', 7)).now).toBe('d 1 =B1*2, c 2 =B2*2, b 3 =B3*2, a 4 =B4*2, bob 7 =B5*2');
});

test('nothing is put apart that both have written into the same entry, or that is the same', () => {
  expect(apart(adds(4, 'ann', 5), adds(4, 'bob', 7)).now).toBe('d 1 =B1*2, c 2 =B2*2, b 3 =B3*2, bob 7 =B4*2');
  expect(apart(adds(5, 'one', 5), adds(5, 'one', 5)).now).toBe('d 1 =B1*2, c 2 =B2*2, b 3 =B3*2, a 4 =B4*2, one 5 =B5*2');
});

test('if one has sorted a list, what each has deleted is gone, and nothing else', () => {
  // The first row is d for her and a for him, and the last one the other way around.
  expect(apart(deletes(1), all(sorts, deletes(1))).now).toBe('b 3 =B1*2, c 2 =B2*2');
  expect(apart(deletes(1), all(sorts, deletes(4))).now).toBe('a 4 =B1*2, b 3 =B2*2, c 2 =B3*2');
  expect(apart(all(sorts, deletes(4)), deletes(1)).now).toBe('a 4 =B1*2, b 3 =B2*2, c 2 =B3*2');
});

test('what one deletes while another one moves it is gone, whoever hears of it first', () => {
  for (const [mover, deleter] of [[1, 2], [2, 1]] as const) {
    const [one, other] = [mover, deleter].map((client) => editWorkbook(LIST, { client })) as [Editor<Workbook>, Editor<Workbook>];
    moves(1, 4)(one);
    deletes(1)(other);
    one.merge(other.changes(one.version));
    other.merge(one.changes(other.version));
    expect([one, other].map(({ document }) => shown(document).replace(/^, |, (?=,)/g, ''))).toEqual(Array(2).fill('c 2 =B1*2, b 3 =B2*2, a 4 =B4*2'));
  }
});

test('what is there although it was deleted stays, if those have seen it who did', () => {
  // Bob and Cathy delete the same row at once, with something else in it for each. So one of the two entries is still there.
  const bob = editWorkbook(LIST, { client: 2 }), cathy = editWorkbook(LIST, { client: 3 });
  all(sorts, deletes(1))(bob);
  deletes(1)(cathy);
  const ann = editWorkbook(LIST, { client: 1 }), known = ann.version;
  bob.merge(cathy.changes(bob.version));
  adds(5, 'bob', 7)(bob);
  const seen = shown(bob.document);
  expect(seen).toMatch(/[ad] \d =/);
  adds(2, 'ann', 9)(ann);
  ann.merge(bob.changes(ann.version));
  ann.reunite(known);
  expect(shown(ann.document)).toBe(seen.replace('c 2', 'ann 9'));
});

test('an entry that both have moved is there once, and leaves no empty row behind', () => {
  expect(apart(moves(1, 4), moves(1, 5)).now).toBe('c 2 =B1*2, b 3 =B2*2, a 4 =B3*2, d 1 =B4*2');
});

test('an empty row that somebody has put in stays', () => {
  const puts: Doing = (editor) => editor.apply(insertLines(editor.document, select(0, '2:2'), 'rows').ops);
  expect(apart(puts, moves(4, 1)).now).toBe('a 4 =B1*2, d 1 =B2*2, , c 2 =B4*2, b 3 =B5*2');
});

test('what one writes goes along with the column that another one moves, also below the last row, and one cell far below costs nothing', () => {
  const start = workbook([sheet('List', { A1: 'a', A3: 'c', B9: 1, A1048576: 'last' })]); // it took 20 seconds and 4 GB
  for (const [typed, there] of [['A2', 'C2'], ['A3', 'C3'], ['A10', 'C10'], ['A400', 'C400']] as const) {
    const [one, other] = [1, 2].map((client) => editWorkbook(start, { client })) as [Editor<Workbook>, Editor<Workbook>];
    one.apply(moveLines(one.document, select(0, 'A:A'), 'columns', 3).ops);
    other.apply(enterText(other.document, select(0, typed), 'new').ops);
    one.merge(other.changes(one.version));
    other.merge(one.changes(other.version));
    for (const { document } of [one, other]) expect(cellsOf(document.sheets[0]!)).toEqual({ C1: 'a', C3: 'c', A9: 1, C1048576: 'last', [there]: 'new' });
    one.undo();
    expect(cellsOf(one.document.sheets[0]!)).toEqual({ A1: 'a', A3: 'c', B9: 1, A1048576: 'last', [typed]: 'new' });
  }
});
