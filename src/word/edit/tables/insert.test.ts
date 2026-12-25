import { expect, test } from 'vitest';
import { embedded, paragraph, run, type Embed } from '../../../core/text/text.ts';
import { applyAll } from '../../../core/document/op.ts';
import { select } from '../../../core/text/edit/index.ts';
import { validate } from '../check.ts';
import { at, caretIn, document, done, table, tableIn } from '../testing.ts';
import { tab } from '../keys.ts';
import { insertFragment } from '../whole.ts';
import { deleteTable, insertTable, splitTable, tableToText, textToTable } from './insert.ts';

test('a new table is as wide as the text and has lines', () => {
  const start = document('ab'), after = done(start, insertTable(start, at(start, 'a|b'), 2, 3));
  expect(after.text).toBe('a\n[|| / ||]\nb');
  expect(tableIn(after.document)).toMatchObject({ props: { style: 'TableGrid' }, columns: [156, 156, 156] });
  expect(after.document.styles['TableGrid']).toBeDefined();
  expect(after.selection.focus.path).toEqual(['body', 2, 'rows', 0, 'cells', 0, 'content']);
});

test('a table in a cell is as wide as the cell', () => {
  const start = document([table([['ab', '']], {}, [100, 100])]), after = done(start, insertTable(start, at(start, 'ab|'), 1, 1)).document;
  expect(tableIn(after, ['body', 0, 'rows', 0, 'cells', 0, 'content']).columns[0]).toBeCloseTo(89.2);
});

test('lines with tabs become rows, and the other way around', () => {
  const start = document('a\tb\nc\nd'), after = done(start, textToTable(start, at(start, '[a\tb\nc]')));
  expect(after.text).toBe('[a|b / c|]\nd');
  expect(done(after.document, tableToText(after.document, at(after.document, '|a'))).text).toBe('a\tb\nc\t\nd');
  expect(done(after.document, tableToText(after.document, at(after.document, '|a'), '\n')).text).toBe('a\nb\nc\n\nd');
});

test('a cell that begins with a table is not joined to the one before', () => {
  const inner = table([['b']]), start = document([table([['a', { blocks: [inner, paragraph('c')] }, 'd']])]), after = done(start, tableToText(start, at(start, '|a')));
  expect([after.text, validate(after.document)]).toEqual(['a\n[b]\nc\td\n', []]);
});

test('paragraphs in so many columns', () => {
  const start = document('a\nb\nc');
  expect(done(start, textToTable(start, at(start, '[a\nb\nc]'), { separator: '\n', columns: 2 })).text).toBe('[a|b / c|]\n');
});

test('formatting stays, and a bookmark may go from one cell to another', () => {
  const start = document([paragraph([embedded({ type: 'bookmarkStart', id: '1', name: 'x' } as never), run('a', { bold: true }), run('\tb'), embedded({ type: 'bookmarkEnd', id: '1' } as never)], { align: 'center' }), paragraph('c')]);
  const [first, second] = tableIn(done(start, textToTable(start, at(start, 'a|\tb'))).document).rows[0]!.cells;
  expect(first!.content.blocks).toEqual([paragraph([embedded({ type: 'bookmarkStart', id: '1', name: 'x' } as never), run('a', { bold: true })], { align: 'center' })]);
  expect(second!.content.blocks).toEqual([paragraph([run('b'), embedded({ type: 'bookmarkEnd', id: '1' } as never)], { align: 'center' })]);
});

test('deleting a table leaves the caret where it was', () => {
  const start = document([paragraph('x'), table([['a']]), paragraph('y')]), after = done(start, deleteTable(start, at(start, '|a')));
  expect([after.text, caretIn(after.document, after.selection)]).toEqual(['x\ny', '|y']);
});

test('Tab goes to the next cell, and makes a row after the last', () => {
  const start = document([table([['ab', 'cd']])]);
  const next = tab(start, at(start, 'a|b'));
  expect([next.ops, next.selection.anchor.offset, next.selection.focus.offset, next.selection.focus.path]).toEqual([[], 0, 2, ['body', 0, 'rows', 0, 'cells', 1, 'content']]);
  expect(done(start, tab(start, next.selection)).text).toBe('[ab|cd / |]\n');
  expect(tab(start, next.selection, true).selection.focus.path).toEqual(['body', 0, 'rows', 0, 'cells', 0, 'content']);
  expect(tab(start, at(start, 'a|b'), true)).toEqual({ ops: [], selection: at(start, 'a|b') });
});

test('Tab in text: a tab, more indent at its start, a level in a list', () => {
  const start = document('ab');
  expect(done(start, tab(start, at(start, 'a|b'))).text).toBe('a\tb');
  expect(done(start, tab(start, at(start, '|ab'))).document.body.blocks[0]).toEqual(paragraph('ab', { indentFirst: 36 }));
  expect(done(start, tab(start, at(start, '[ab]'))).document.body.blocks[0]).toEqual(paragraph('ab', { indentStart: 36 }));
  expect(tab(start, at(start, 'a|b'), true).ops).toEqual([]);
});

test('halves of controls do not come along into cells, bookmarks do', () => {
  const marker = (type: string, more: object = {}) => embedded({ type, ...more } as Embed);
  const start = document([paragraph([run('a'), marker('controlStart', { kind: 'text' }), run('b')]), paragraph([run('c'), marker('controlEnd'), marker('bookmarkStart', { id: '1', name: 'x' }), run('d')]), paragraph([run('e'), marker('bookmarkEnd', { id: '1' })])]);
  expect(done(start, textToTable(start, at(start, 'c|'))).text).toBe('ab\n[c<bookmarkStart>d]\ne<bookmarkEnd>');
});

test('taking a table apart', () => {
  const start = document([table([['a'], ['b'], ['c']])]), after = done(start, splitTable(start, at(start, 'b|')));
  expect([after.text, after.selection.focus]).toEqual(['[a]\n\n[b / c]\n', { path: ['body'], offset: 1 }]);
  expect(splitTable(start, at(start, 'a|')).ops).toEqual([]);
});

test('there is no table within a line: the words of a phonetic guide take none, and of one that is pasted nothing', () => {
  const words = { blocks: [{ ...paragraph('base'), open: true }] }, start = document([paragraph([embedded({ type: 'ruby', base: words, text: words } as Embed)])]), on = select(['body', 0, 'base'], 0, 4);
  expect([insertTable(start, on, 1, 1).ops, textToTable(start, on).ops]).toEqual([[], []]);
  const after = done(start, insertFragment(start, on, { blocks: [table([['a']]), paragraph('b')] })).document;
  expect(validate(after)).toEqual([]);
  expect(validate(applyAll(start, [{ path: ['body', 0, 'base'], set: { blocks: [table([['a']])] } }])).map(({ message }) => message)).toEqual(['A table within a line']);
});
