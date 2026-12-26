import { expect, test } from 'vitest';
import { paragraph, run, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { WordDocument } from '../model.ts';
import { applyStyle, createStyle, modifyStyle, removeStyle, stylesOf, updateStyle } from './styles.ts';
import { at, document, done, table, tableIn } from './testing.ts';
import { applyAll } from '../../core/document/op.ts';

const here = at(document(''), '|'), block = (value: WordDocument, index = 0) => value.body.blocks[index] as Paragraph;

test('a paragraph style replaces what the paragraph had, but not a word in italics', () => {
  const start = document([paragraph([run('mostly ', { size: 20 }), run('it', { size: 20, italic: true })], { align: 'center', style: 'Quote' })]);
  expect(block(done(start, applyStyle(start, at(start, 'mos|tly'), 'Heading2')).document)).toEqual(paragraph([run('mostly '), run('it', { italic: true })], { style: 'Heading2' }));
});

test('on a part of a paragraph, the character style that is linked to it', () => {
  const start = document('one two');
  const after = done(start, applyStyle(start, at(start, 'one [two]'), 'Heading1')).document;
  expect(block(after)).toEqual(paragraph([run('one '), run('two', { style: 'Heading1Char' })]));
});

test('the default style is no style', () => {
  const start = document([paragraph('a', { style: 'Heading1' })]);
  expect(block(done(start, applyStyle(start, at(start, '|a'), 'Normal')).document)).toEqual(paragraph('a'));
});

test("one of Word's own styles comes into the document when it is first used", () => {
  const start = document('abc'), after = done(start, applyStyle(start, at(start, '[abc]'), 'Caption')).document;
  expect(after.styles['Caption']).toMatchObject({ name: 'caption', basedOn: 'Normal' });
  expect(block(after).props).toEqual({ style: 'Caption' });
});

test('a style by the same name but another id is found', () => {
  const start = createDocument('abc', { styles: { a0: { type: 'paragraph', name: 'Normal', default: true }, b1: { type: 'paragraph', name: 'Heading 1' } } });
  expect(block(done(start, applyStyle(start, at(start, '|abc'), 'Heading1')).document).props).toEqual({ style: 'b1' });
});

test('a table style', () => {
  const start = document([table([['a']])]);
  expect(tableIn(done(start, applyStyle(start, at(start, '|a'), 'TableGrid')).document).props).toEqual({ style: 'TableGrid' });
});

test('a new style from what the selection looks like, which it then has', () => {
  const start = document([paragraph([run('abc', { bold: true, language: 'de' })], { align: 'center', style: 'Quote' })]);
  const after = done(start, createStyle(start, at(start, 'a|bc'), 'My Own!')).document;
  expect(after.styles['MyOwn']).toEqual({ type: 'paragraph', name: 'My Own!', custom: true, quick: true, basedOn: 'Quote', character: { bold: true }, paragraph: { align: 'center' } });
  expect(block(after)).toEqual(paragraph([run('abc', { language: 'de' })], { style: 'MyOwn' }));
});

test('changing a style says only what changes', () => {
  const start = document('');
  expect(modifyStyle(start, here, 'Heading1', { name: 'heading 1', next: null, character: { size: 20, bold: true }, paragraph: { spaceBefore: null } }).ops).toEqual([
    { path: ['styles', 'Heading1', 'next'], set: undefined },
    { path: ['styles', 'Heading1', 'character', 'bold'], set: true },
    { path: ['styles', 'Heading1', 'paragraph', 'spaceBefore'], set: undefined },
  ]);
});

test('a style takes over what the selection looks like, which then has nothing of its own', () => {
  const start = document([paragraph([run('abc', { size: 30 })], { style: 'Heading1', align: 'end' })]);
  const after = done(start, updateStyle(start, at(start, '|abc'), 'Heading1')).document;
  expect([after.styles['Heading1']!.character!.size, after.styles['Heading1']!.paragraph!.align]).toEqual([30, 'end']);
  expect(block(after)).toEqual(paragraph('abc', { style: 'Heading1' }));
});

test('what had a removed style gets the one it was based on', () => {
  const start = document([paragraph('a', { style: 'B' }), table([[{ blocks: [paragraph('b', { style: 'B' })] }]]), paragraph('c', { style: 'C' })], {
    styles: { N: { type: 'paragraph', name: 'Normal', default: true }, A: { type: 'paragraph', name: 'A' }, B: { type: 'paragraph', name: 'B', basedOn: 'A' }, C: { type: 'paragraph', name: 'C', basedOn: 'B', next: 'B' } },
  });
  const after = applyAll(start, removeStyle(start, here, 'B').ops);
  expect(Object.keys(after.styles)).toEqual(['N', 'A', 'C']);
  expect(after.styles['C']).toEqual({ type: 'paragraph', name: 'C', basedOn: 'A' });
  expect([block(after).props, (tableIn(after).rows[0]!.cells[0]!.content.blocks[0] as Paragraph).props, block(after, 2).props]).toEqual([{ style: 'A' }, { style: 'A' }, { style: 'C' }]);
  expect(removeStyle(start, here, 'N').ops).toEqual([]);
});

test('which styles the selection has', () => {
  const start = document([paragraph([run('ab'), run('cd', { style: 'Strong' })], { style: 'Title' }), paragraph('e')]);
  expect(stylesOf(start, at(start, 'c|d'))).toEqual({ paragraph: 'Title', character: 'Strong' });
  expect(stylesOf(start, at(start, '[abcd\ne]'))).toEqual({});
});
