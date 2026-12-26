import { expect, test } from 'vitest';
import { paragraph, run } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { at, caretIn, document, done, table, tableIn, type Done } from '../testing.ts';
import type { TextEdit, TextSelection } from '../../../core/text/edit/index.ts';
import { deleteColumns, deleteRows, insertColumns, insertRows, moveColumns, moveRows } from './rows.ts';

type Command<A extends unknown[]> = (document: WordDocument, selection: TextSelection, ...options: A) => TextEdit;
const on = <A extends unknown[]>(rows: Parameters<typeof table>[0], place: string | readonly [string, string], command: Command<A>, ...options: A): Done => {
  const start = document([table(rows)]);
  return done(start, command(start, typeof place === 'string' ? at(start, place) : at(start, ...place), ...options));
};
const start = (text = '') => ({ text, props: { merge: 'start' } as const }), goesOn = { props: { merge: 'continue' } as const }, wide = (text: string, span = 2) => ({ text, props: { span } });
const columns = ({ document }: Done): readonly number[] => (tableIn(document) as Table).columns;

test('rows above and below, as many as are selected', () => {
  expect(on([['a'], ['b']], '|b', insertRows, 'above').text).toBe('[a /  / b]\n');
  expect(on([['a'], ['b'], ['c']], ['[a', 'b]'], insertRows, 'below').text).toBe('[a / b /  /  / c]\n');
});

test('a new row looks like the one it is made from', () => {
  const doc = document([table([{ cells: [{ blocks: [paragraph([run('a', { bold: true })], { align: 'center' })], props: { shading: { fill: { rgb: 'FF0000' } } } }], props: { header: true, height: { points: 30, rule: 'atLeast' } } }])]);
  const row = tableIn(done(doc, insertRows(doc, at(doc, '|a'))).document).rows[1]!;
  expect(row).toEqual({ props: { height: { points: 30, rule: 'atLeast' } }, cells: [{ props: { shading: { fill: { rgb: 'FF0000' } } }, content: { blocks: [paragraph('', { align: 'center' }, { bold: true })] } }] });
});

test('a row within a merged cell goes through it', () => {
  expect(on([[start('m'), 'a'], [goesOn, 'b']], '|a', insertRows, 'below').text).toBe('[m|a / ^| / ^|b]\n');
  expect(on([[start('m'), 'a'], [goesOn, 'b']], '|b', insertRows, 'below').text).toBe('[m|a / ^|b / |]\n');
});

test('a merged cell that loses its first row goes on with its text', () => {
  const after = on([[start('m'), 'a'], [goesOn, 'b'], [goesOn, 'c']], '|a', deleteRows);
  expect(after.text).toBe('[m|b / ^|c]\n');
  expect(on([[start('m'), 'a'], [goesOn, 'b']], '|a', deleteRows).text).toBe('[m|b]\n');
});

test('deleting all rows or columns deletes the table', () => {
  expect(on([['a'], ['b']], ['[a', 'b]'], deleteRows).text).toBe('');
  expect(on([['a', 'b']], ['[a', 'b]'], deleteColumns).text).toBe('');
});

test('columns before and after; what spans the place gets wider', () => {
  expect(on([['a', 'b'], [wide('c')]], '|b', insertColumns, 'before').text).toBe('[a||b / c~3]\n');
  expect(on([['a', 'b'], [wide('c')]], '|b', insertColumns, 'after').text).toBe('[a|b| / c~2|]\n');
  expect(columns(on([['a', 'b']], '|a', insertColumns, 'after', 2))).toEqual([100, 100, 100, 100]);
});

test('deleting a column makes narrower what spans it', () => {
  const after = on([['a', 'b', 'c'], [wide('d'), 'e'], [wide('f', 3)]], '|b', deleteColumns);
  expect(after.text).toBe('[a|c / d|e / f~2]\n');
  expect(columns(after)).toEqual([100, 100]);
});

test('a row that has nothing left goes', () => {
  expect(on([['a', 'b'], { cells: ['c'], props: { columnsAfter: 1 } }], '|a', deleteColumns).text).toBe('[b]\n');
  expect(on([['a', 'b'], { cells: ['c'], props: { columnsAfter: 1 } }], '|c', deleteColumns).selection.anchor.path).toEqual(['body', 0, 'rows', 0, 'cells', 0, 'content']);
});

test('rows are moved, not made again', () => {
  const start = document([table([['a'], ['b'], ['c'], ['d']])]), edit = moveRows(start, at(start, '[a', 'b]'), 3);
  expect(edit.ops).toEqual([{ path: ['body', 0, 'rows'], move: 0, count: 2, to: 1 }]);
  const after = done(start, edit);
  expect([after.text, caretIn(after.document, { anchor: after.selection.anchor, focus: after.selection.focus })]).toEqual(['[c / a / b / d]\n', 'b|']);
});

test('rows within a merged cell stay where they are', () => {
  expect(on([[start('m'), 'a'], [goesOn, 'b'], ['x', 'c']], '|c', moveRows, 1).text).toBe('[m|a / ^|b / x|c]\n');
});

test('columns are moved in every row', () => {
  expect(on([['a', 'b', 'c'], ['d', wide('e')]], '|a', moveColumns, 3).text).toBe('[b|c|a / e~2|d]\n');
  expect(on([['a', 'b', 'c'], ['d', wide('e')]], '|a', moveColumns, 2).text).toBe('[a|b|c / d|e~2]\n');
  const after = on([['a', 'bc']], 'bc|', moveColumns, 0);
  expect([after.text, caretIn(after.document, after.selection)]).toEqual(['[bc|a]\n', 'bc|']);
});
