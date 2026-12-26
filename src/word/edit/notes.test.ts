import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { addComment } from './comments.ts';
import { convertNotes, followNote, insertNote, nextNote, setNoteProps } from './notes.ts';
import { openHeader } from './sections.ts';
import { at, document, done, shown } from './testing.ts';
import { typeText } from './text.ts';

const start = document('ab'), noted = done(start, insertNote(start, at(start, 'a|b')));

test('the caret goes into the new note, and out again', () => {
  expect(noted.text).toBe('a<footnote>b');
  const typed = done(noted.document, typeText(noted.document, noted.selection, 'x'));
  expect(typed.document.body.blocks[0]).toMatchObject({ content: [{}, { embed: { content: { blocks: [{ props: { style: 'FootnoteText' }, content: [{ embed: { type: 'noteMark' } }, { text: ' x' }] }] } }, props: { style: 'FootnoteReference' } }, {}] });
  expect(followNote(typed.document, typed.selection)!.focus).toEqual({ path: ['body'], offset: 2 });
  expect(followNote(typed.document, at(typed.document, 'a|'))!.focus.path).toEqual(['body', 1, 'content']);
});

test('what follows a note is not raised as its number is', () => {
  const after = done(noted.document, typeText(noted.document, { anchor: { path: ['body'], offset: 2 }, focus: { path: ['body'], offset: 2 } }, 'x')).document;
  expect(after.body.blocks[0]).toMatchObject({ content: [{ text: 'a' }, {}, { text: 'xb', props: {} }] });
});

test('no notes in notes', () => {
  expect(insertNote(noted.document, noted.selection).ops).toEqual([]);
});

test('nor in headers', () => {
  const { document: open, selection } = done(start, openHeader(start, { section: 0, kind: 'headers', variant: 'default' }));
  expect([insertNote(open, selection).ops, addComment(open, selection, { author: 'A', text: 'x' })]).toEqual([[], { id: '', ops: [], selection }]);
});

test('footnotes become endnotes', () => {
  expect(shown(applyAll(noted.document, convertNotes(noted.document, noted.selection, 'endnote').ops))).toBe('a<endnote>b');
});

test('from one to the next', () => {
  const two = done(noted.document, insertNote(noted.document, at(noted.document, 'b|'))).document, go = (offset: number, direction: -1 | 1) =>
    nextNote(two, { anchor: { path: ['body'], offset }, focus: { path: ['body'], offset } }, direction)?.anchor.offset;
  expect([go(0, 1), go(2, 1), go(4, 1), go(4, -1), go(1, -1)]).toEqual([1, 3, undefined, 1, undefined]);
});

test('how they are numbered', () => {
  expect(done(start, setNoteProps(start, at(start, '|a'), 'footnote', { format: 'lowerRoman' })).document.settings.footnotes).toEqual({ format: 'lowerRoman' });
  expect(done(start, setNoteProps(start, at(start, '|a'), 'footnote', { restart: 'page' }, 'selection')).document.section.footnotes).toEqual({ restart: 'page' });
});
