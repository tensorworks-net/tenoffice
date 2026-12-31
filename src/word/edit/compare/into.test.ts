import { expect, test } from 'vitest';
import { applyAll } from '../../../core/document/op.ts';
import { equal } from '../../../core/equal.ts';
import { select } from '../../../core/text/edit/index.ts';
import { paragraph, plainText, run } from '../../../core/text/text.ts';
import { editDocument } from '../editor.ts';
import { acceptRevisions, rejectRevisions, revisionsIn } from '../revisions.ts';
import { at, document, table } from '../testing.ts';
import { compareInto } from './index.ts';

const HOME = select(['body'], 0), who = { author: 'Ann' };
const said = (value: ReturnType<typeof document>, how: typeof acceptRevisions): string => plainText(applyAll(value, how(value, HOME).ops).body);

test('in the document that is open, as one step', () => {
  const open = document('One\ntwo three\nfour', { properties: { title: 'Mine' } }), other = document('One\ntwo 3\nfour\nfive', { properties: { title: 'Theirs' } });
  const editor = editDocument(open), before = editor.document, { edit: { ops, selection } } = compareInto(before, at(before, 'O|ne'), other, who);
  editor.apply(ops, { selection });
  expect([said(editor.document, rejectRevisions), said(editor.document, acceptRevisions)]).toEqual([plainText(open.body), plainText(other.body)]);
  expect(editor.document.properties.title).toBe('Mine');
  expect(editor.document.body.blocks[0]).toBe(before.body.blocks[0]); // and so do carets in it stay
  expect(selection.focus.offset).toBe(1);
  editor.undo();
  expect(equal(editor.document, before)).toBe(true);
});

test('as the newer of the two', () => {
  const open = document('One 2'), other = document('One two'), { edit: { ops } } = compareInto(open, HOME, other, who, { is: 'newer' }), both = applyAll(open, ops);
  expect([said(both, rejectRevisions), said(both, acceptRevisions)]).toEqual(['One two', 'One 2']);
});

test('nothing for the same text, and what is not tracked is told', () => {
  const open = document([paragraph('a'), table([['b', 'c']])]);
  expect(compareInto(open, HOME, document([paragraph('a'), table([['b', 'c']])]), who).edit.ops).toEqual([]);
  const { edit: { ops }, untracked } = compareInto(open, HOME, { ...open, settings: { ...open.settings, defaultTabSize: 99 } }, who);
  expect([ops, untracked]).toEqual([[{ path: ['settings'], set: { ...open.settings, defaultTabSize: 99 } }], ['settings']]);
});

test('a document stays protected, and goes on tracking', () => {
  const open = document('a', { settings: { ...document('').settings, trackChanges: true } }), other = document([paragraph([run('a', { bold: true })])], { settings: { ...document('').settings, protection: { type: 'readOnly', enforced: true } } });
  const both = applyAll(open, compareInto(open, HOME, other, who).edit.ops);
  expect(both.settings).toEqual(open.settings);
  expect(revisionsIn(both)).toHaveLength(1);
  expect(revisionsIn(applyAll(open, compareInto(open, HOME, other, who, { formatting: false }).edit.ops))).toEqual([]);
});
