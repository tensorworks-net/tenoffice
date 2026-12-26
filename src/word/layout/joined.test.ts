// Hidden marks between paragraphs, and what else decides about the space between them, as Word's own PDFs have it.
import { expect, test } from 'vitest';
import { paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { Table } from '../model.ts';
import { bodiesOf, lay, SECTION, wordDocument, type Parts } from './testing.ts';

const places = (blocks: readonly Block[], parts?: Parts): string[] => bodiesOf(lay(wordDocument(blocks, parts))).flat();
const hidden = { mark: { hidden: true } };
const joining = (text: string, props: Parameters<typeof paragraph>[1] = {}): Block => ({ ...paragraph(text, props), ...hidden });
const unseen = (props: Parameters<typeof paragraph>[1] = {}): Block => ({ ...paragraph([run('x', { hidden: true })], props), ...hidden });
const cells = (...contents: readonly (readonly Block[])[]): Block => ({ type: 'table', block: true, columns: [100],
  props: { cellMargins: { start: 0, end: 0 }, layout: 'fixed' }, rows: contents.map((blocks) => ({ props: {}, cells: [{ props: {}, content: richText(blocks) }] })) } satisfies Table) as unknown as Block;
const styles = { TableNormal: { type: 'table', name: 'Normal Table', default: true }, N: { type: 'paragraph', name: 'Normal', default: true }, A: { type: 'paragraph', name: 'A', paragraph: { spaceBefore: 4, spaceAfter: 6, contextualSpacing: true } } } as never;

test('paragraphs joined by a hidden mark look like the first and end like the last', () => { // word-stops-hidden.docx HD1
  expect(places([paragraph('up'), joining('a', { indentFirst: 5, spaceBefore: 3 }), paragraph('b', { indentFirst: 20, spaceBefore: 9, spaceAfter: 7 }), paragraph('c')]))
    .toEqual(['10,10 up', '15,23 ab', '10,40 c']);
});

test('a hidden paragraph among joined ones ends nothing', () => { // word-stops-hidden.docx HD6
  expect(places([joining('a'), unseen(), paragraph('b')])).toEqual(['10,10 ab']);
  expect(places([unseen(), paragraph('b')])).toEqual(['10,10 b']);
});

test('a style can hide a paragraph, and its mark alone', () => { // 001631.doc
  const hiding = { H: { type: 'paragraph', name: 'H', character: { hidden: true } } } as never;
  expect(places([paragraph('a'), paragraph('x', { style: 'H' }), paragraph('b')], { styles: hiding })).toEqual(['10,10 a', '10,20 b']);
  expect(places([paragraph([run('a', { hidden: false })], { style: 'H' }), paragraph('b')], { styles: hiding })).toEqual(['10,10 ab']);
});

test('the last mark in a cell cannot be hidden', () => { // word-hidden-paragraphs.docx HP2
  expect(places([cells([paragraph('a'), unseen()], [paragraph('b')]), paragraph('c')])).toEqual(['10,10 a', '10,20', '10,30 b', '10,40 c']);
  expect(places([cells([unseen(), paragraph('a')], [paragraph('b')])])).toEqual(['10,10 a', '10,20 b']);
});

test('a hidden paragraph of another style keeps the space between those around it', () => { // word-hidden-paragraphs.docx HP6
  const own = { style: 'A' };
  expect(places([paragraph('a', own), unseen(own), paragraph('b', own)], { styles })).toEqual(['10,14 a', '10,24 b']);
  expect(places([paragraph('a', own), unseen(), paragraph('b', own)], { styles })).toEqual(['10,14 a', '10,30 b']);
});

test('at the ends of a row paragraphs are compared with one of the default style', () => { // word-stops-text.docx PB6
  const props = { spaceBefore: 4, spaceAfter: 6, contextualSpacing: true };
  expect(places([paragraph('up'), cells([paragraph('a', props)]), paragraph('c')], { styles })).toEqual(['10,10 up', '10,20 a', '10,30 c']);
  expect(places([paragraph('up'), cells([paragraph('a', { ...props, style: 'A' })]), paragraph('c')], { styles })).toEqual(['10,10 up', '10,24 a', '10,40 c']);
});

const line = { style: 'single', width: 1, space: 2 }, boxed = { borderTop: line, borderBottom: line };
test('borders that only differ in the line between them are one box, with the space of either', () => { // word-stops-text.docx PB1
  expect(places([paragraph('a', boxed), paragraph('b', { ...boxed, borderBetween: line }), paragraph('c')])).toEqual(['10,13 a', '10,25 b', '10,38 c']);
});

test('what is not seen between paragraphs, as where a content control begins, does not divide their box', () => { // BusinessLetter_TP10067038.dotx
  const begins = { type: 'controlStart', block: true, id: 'c' } as unknown as Block;
  const whole = ['10,13 a', '10,23 b', '10,36 c'];
  expect(places([paragraph('a', boxed), paragraph('b', boxed), paragraph('c')])).toEqual(whole);
  expect(places([begins, paragraph('a', boxed), begins, unseen(), begins, paragraph('b', boxed), begins, paragraph('c')])).toEqual(whole);
});

test('a line too thin to be seen keeps the space between it and the text', () => { // word-stops-text.docx PB4
  const thin = { style: 'single', width: 0, space: 2 };
  expect(places([paragraph('a', { borderTop: thin }), paragraph('b')])).toEqual(['10,12 a', '10,22 b']);
});

test('a box ends before the mark of a section that takes no room', () => { // word-stops-text.docx PB3
  const mark = paragraph('', { ...boxed, section: SECTION });
  expect(places([paragraph('a', boxed), mark, paragraph('c')], { section: { start: 'continuous' } })).toEqual(['10,13 a', '10,26', '10,26 c']);
});
