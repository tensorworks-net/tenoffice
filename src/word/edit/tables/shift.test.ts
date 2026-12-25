import { expect, test } from 'vitest';
import { paragraph } from '../../../core/text/text.ts';
import { asFragment, pasteRows } from '../clipboard/paste.ts';
import { validate } from '../check.ts';
import { at, document, done, table, tableIn } from '../testing.ts';
import { joinTables } from './join.ts';
import { deleteCells, insertCells } from './shift.ts';

const nine = () => document([table([['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']])]);
const sound = (document: Parameters<typeof validate>[0]) => expect(validate(document)).toEqual([]);

test('cells go and those right of them move over', () => {
  const start = nine(), after = done(start, deleteCells(start, at(start, 'b[', ']e'), 'left'));
  expect(after.text).toBe('[a|c / d|f / g|h|i]\n');
  expect(tableIn(after.document).rows.map(({ props }) => props.columnsAfter)).toEqual([1, 1, undefined]);
  sound(after.document);
});

test('cells go and those below move up', () => {
  const start = nine();
  expect(done(start, deleteCells(start, at(start, 'b|'), 'up')).text).toBe('[a|e|c / d|h|f / g||i]\n');
  expect(done(start, deleteCells(start, at(start, 'd[', ']h'), 'up')).text).toBe('[a|b|c / ||f / ||i]\n');
});

test('whole rows of cells go as rows', () => {
  const start = nine();
  expect(done(start, deleteCells(start, at(start, 'd[', ']f'), 'left')).text).toBe('[a|b|c / g|h|i]\n');
});

test('cells come and the others move to the right or down', () => {
  const start = nine(), right = done(start, insertCells(start, at(start, 'e|'), 'right'));
  expect(right.text).toBe('[a|b|c / d||e|f / g|h|i]\n');
  expect(tableIn(right.document).columns).toHaveLength(4);
  expect(tableIn(right.document).rows.map(({ props }) => props.columnsAfter)).toEqual([1, undefined, 1]);
  sound(right.document);
  expect(done(start, insertCells(start, at(start, 'e|'), 'down')).text).toBe('[a|b|c / d||f / g|e|i / |h|]\n');
});

test('merged cells are not torn apart', () => {
  const start = document([table([['a', { text: 'b', props: { merge: 'start' } }], ['c', { props: { merge: 'continue' } }]])]);
  expect(deleteCells(start, at(start, 'a|'), 'left').ops).toEqual([]);
  expect(insertCells(start, at(start, 'a|'), 'right').ops).toEqual([]);
  expect(done(start, deleteCells(start, at(start, 'a|'), 'up')).text).toBe('[c|b / |^]\n');
});

test('two tables become one', () => {
  const start = document([table([['a', 'b']]), paragraph(''), table([['c', 'd', 'e']])]), after = done(start, joinTables(start, at(start, 'a|')));
  expect(after.text).toBe('[a|b / c|d|e]\n');
  sound(after.document);
});

test('rows are pasted as rows', () => {
  const start = nine(), rows = asFragment(document([table([['x', 'y']], {}, [30, 40])]));
  const after = done(start, pasteRows(start, at(start, 'd|'), rows, 'above'));
  expect(after.text).toBe('[a|b|c / x|y / d|e|f / g|h|i]\n');
  sound(after.document);
});
