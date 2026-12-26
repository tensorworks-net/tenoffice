import { describe, expect, test } from 'vitest';
import { parse, show } from '../../../../test/notation.ts';
import { applyAll } from '../../document/op.ts';
import { paragraph, richText } from '../text.ts';
import { deleteBackward, deleteForward, deleteSelection } from './delete.ts';
import type { Unit } from './move.ts';
import { caret, select, type TextEdit, type TextSelection } from './selection.ts';

const run = (notation: string, command: (document: unknown, selection: TextSelection, unit?: Unit) => TextEdit, unit?: Unit): string => {
  const { text, selection } = parse(notation);
  const edit = command(text, selection, unit);
  return show(applyAll(text, edit.ops), edit.selection);
};

const cases = (title: string, command: typeof deleteBackward, rows: Record<string, readonly [string, string, Unit?]>) =>
  describe(title, () => {
    for (const [name, [before, after, unit]] of Object.entries(rows)) test(name, () => expect(run(before, command, unit)).toBe(after));
  });

cases('Backspace', deleteBackward, {
  'nothing over the start of a control': ['ab\n«|c\n»d\n', 'ab\n«|c\n»d\n'],
  'nor if the text before that has no mark': ['ab«|c\n»d\n', 'ab«|c\n»d\n'],
  'takes the letter before': ['ab|c\n', 'a|c\n'],
  'takes a letter as a reader counts': ['a👨‍👩‍👧|c\n', 'a|c\n'],
  'takes a word and the spaces after it': ['one two |three\n', 'one |three\n', 'word'],
  'joins paragraphs': ['ab\n|cd\n', 'ab|cd\n'],
  'removes an empty paragraph before': ['ab\n\n|cd\n', 'ab\n|cd\n'],
  'does nothing at the start': ['|ab\n', '|ab\n'],
  'takes a picture': ['a@|b\n', 'a|b\n'],
  'takes the selection': ['a[bc]d\n', 'a|d\n'],
  'passes over markers': ['a{b|}c\n', 'a{|}c\n'],
  'passes over a marker beside the caret': ['a{b}|c\n', 'a{|}c\n'],
  'leaves other markers beside the letter alone': ['ab{}|c\n', 'a|{}c\n'],
  'takes a comment with the last of its text': ['a<b|>c\n', 'a|c\n'],
  'takes a field with the last of its text': ['a(b)|c\n', 'a|c\n'],
  'leaves a table alone': ['a\n#|b\n', 'a\n#|b\n'],
  'takes an empty paragraph after a table': ['#|\nb\n', '#|b\n'],
  'keeps an empty paragraph between tables': ['#|\n#b\n', '#|\n#b\n'],
  'keeps the last paragraph': ['#|\n', '#|\n'],
  'does not join out of a control': ['a\n«|b\n»c\n', 'a\n«|b\n»c\n'],
  'takes the letter before a table, not the table': ['ab|#c\n', 'a|\n#c\n'],
  'leaves an empty paragraph where text without a mark was': ['a\nb|#c\n', 'a\n|\n#c\n'],
});

cases('Delete', deleteForward, {
  'nothing over the start of a control': ['ab|\n«c\n»d\n', 'ab|\n«c\n»d\n'],
  'nor if the text before that has no mark': ['ab|«c\n»d\n', 'ab|«c\n»d\n'],
  'takes the letter after': ['a|bc\n', 'a|c\n'],
  'takes a word': ['|one two\n', '|two\n', 'word'],
  'joins paragraphs': ['ab|\ncd\n', 'ab|cd\n'],
  'does nothing at the end': ['ab|\n', 'ab|\n'],
  'passes over markers': ['a|{b}c\n', 'a|{}c\n'],
  'leaves a table alone': ['a|\n#b\n', 'a|\n#b\n'],
  'takes an empty paragraph before a table': ['a\n|\n#b\n', 'a|\n#b\n'],
  'leaves a table alone after text without a mark': ['ab|#c\n', 'ab|#c\n'],
  'takes all after text without a mark': ['ab|#c\n', 'ab|\n', 'text'],
  'counts what goes before the caret too': ['a<|b>c\n', 'a|c\n'],
});

cases('deleting a selection', deleteSelection, {
  'across paragraphs': ['a[b\nc\nd]e\n', 'a|e\n'],
  'backwards': ['a]b\nc[d\n', 'a|d\n'],
  'with a table in it': ['a[b\n#c]d\n', 'a|d\n'],
  'up to a table keeps the paragraph’s end': ['a[b\nc\n]#d\n', 'a|\n#d\n'],
  'whole paragraphs before a table': ['[ab\nc\n]#d\n', '#|d\n'],
  'between tables leaves a paragraph': ['#[ab\nc\n]#d\n', '#|\n#d\n'],
  'to the end leaves the last mark': ['a[b\nc\n]', 'a|\n'],
  'all of it': ['[ab\nc\n]', '|\n'],
  'half of a comment': ['a[b<c]d>e\n', 'a|<d>e\n'],
  'the other half': ['a<b[c>d]e\n', 'a<b|>e\n'],
  'a comment with its text': ['a[b<c>d]e\n', 'a|e\n'],
  'just the text of a comment': ['a<[b]>c\n', 'a|c\n'],
  'just the text of a bookmark': ['a{[b]}c\n', 'a{|}c\n'],
  'the field’s beginning and all its text': ['a[(b]c)d\n', 'a|(c)d\n'],
  'one side of a control stays, with a paragraph’s end before it': ['a[b\n«c]d\n»e\n', 'a|\n«d\n»e\n'],
  'all in a control leaves it a paragraph': ['a\n«[b\nc\n]»d\n', 'a\n«|\n»d\n'],
  'a control and what is around it': ['a[b\n«c\n»d]e\n', 'a|e\n'],
  'a table that kept text without a mark apart': ['ab[#]c\n', 'ab\n|c\n'],
  'the last text, which has no mark': ['ab\n#[c]', 'ab\n#|\n'],
  'half a comment and paragraphs before a table': ['a[b\nc<d\n]#e>\n', 'a|<\n#e>\n'],
});

describe('what joined paragraphs look like', () => {
  const start = richText([paragraph('ab', { align: 'center', keepLines: true }), paragraph('cd', { align: 'end', indentStart: 9 })]);
  const join = (document: typeof start, selection: TextSelection) => applyAll(document, deleteSelection(document, selection).ops).blocks;

  test('the first', () => {
    expect(join(start, select([], 1, 4))).toEqual([paragraph('ad', { align: 'center', keepLines: true })]);
    expect(join(start, select([], 1, 5))).toEqual([paragraph('a', { align: 'center', keepLines: true })]);
  });
  test('the last, if nothing is left of the first', () => {
    expect(join(start, select([], 0, 4))).toEqual([paragraph('d', { align: 'end', indentStart: 9 })]);
  });
  test('a section ends where it ended', () => {
    const text = richText([paragraph('ab', { align: 'center' }), paragraph('cd', { section: { width: 1 } })]);
    expect(join(text, select([], 2, 3))).toEqual([paragraph('abcd', { align: 'center', section: { width: 1 } })]);
  });
  test('a drop cap joins the paragraph, not the other way around', () => {
    const text = richText([paragraph('T', { frame: { dropCap: 'drop' } }), paragraph('his', { align: 'justify' })]);
    expect(applyAll(text, deleteBackward(text, caret([], 2)).ops).blocks).toEqual([paragraph('This', { align: 'justify' })]);
  });
});

test('one operation, with no more in it than is meant', () => {
  const { text } = parse('ab\ncd\n');
  expect(deleteBackward(text, caret([], 2)).ops).toEqual([{ path: [], delta: [{ retain: 1 }, { delete: 1 }] }]);
  expect(deleteBackward(text, caret([], 3)).ops).toEqual([{ path: [], delta: [{ retain: 2 }, { delete: 1 }] }]);
});
