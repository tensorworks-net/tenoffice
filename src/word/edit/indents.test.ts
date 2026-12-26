import { expect, test } from 'vitest';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { paragraph, run, type Paragraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';
import { formatParagraphs, indentParagraphs } from './format.ts';
import { tab } from './keys.ts';
import { toggleList } from './lists.ts';
import { at, document, done } from './testing.ts';
import { backspace } from './text.ts';

// A style of Chinese documents: the first line two characters in, which are 12 points wide here.
const styles = { N: { type: 'paragraph', name: 'Normal', default: true, paragraph: { indentFirst: 20, indentFirstChars: 2 } } } as unknown as WordDocument['styles'];
const start = (props: ParagraphProps, parts: Partial<WordDocument> = {}): WordDocument => document([paragraph([run('ab')], props)], parts);
const after = (from: WordDocument, edit: (document: WordDocument) => Parameters<typeof done>[1]) => {
  const { document: now } = done(from, edit(from)), { props } = now.body.blocks[0] as Paragraph, { indentFirst, indentStart } = resolveParagraph(now, props).props;
  return { props, seen: [indentFirst ?? 0, indentStart ?? 0] };
};
const all = (from: WordDocument) => at(from, '[ab]');

test('an indent set in points takes the place of one in characters', () => {
  const chars = start({ indentStart: 10, indentStartChars: 1 });
  expect(after(chars, (from) => formatParagraphs(from, all(from), { indentStart: 72 }))).toEqual({ props: { indentStart: 72 }, seen: [0, 72] });
  expect(after(chars, (from) => indentParagraphs(from, all(from), 1)).props).toEqual({ indentStart: 36 });
  expect(after(chars, (from) => formatParagraphs(from, all(from), { indentStart: 10, indentStartChars: 3 })).props).toEqual({ indentStart: 10, indentStartChars: 3 });
});

test('where a style has it in characters, these are said not to count', () => {
  const styled = start({}, { styles });
  expect(after(styled, (from) => formatParagraphs(from, all(from), { indentFirst: 0 }))).toEqual({ props: { indentFirst: 0, indentFirstChars: 0 }, seen: [0, 0] });
  expect(after(styled, (from) => formatParagraphs(from, all(from), { align: 'center' })).props).toEqual({ align: 'center' });
  expect(after(start({ indentFirst: 5, indentFirstChars: 0 }, { styles }), (from) => formatParagraphs(from, all(from), { indentFirst: null }))).toMatchObject({ props: {}, seen: [24, 0] });
});

test('an item of a list stands as its list says', () => {
  expect(after(start({}, { styles }), (from) => toggleList(from, all(from), 'number'))).toMatchObject({ props: { indentFirstChars: 0 }, seen: [-18, 36] });
  expect(after(start({}), (from) => toggleList(from, all(from), 'number')).props.indentFirstChars).toBeUndefined();
});

test('Tab and the steps of indents go by the tabs of the document', () => {
  const from = start({}, { settings: { ...document('').settings, defaultTabSize: 21 } });
  expect(after(from, (from) => tab(from, at(from, '|ab'))).seen).toEqual([21, 0]);
  expect(after(from, (from) => indentParagraphs(from, all(from), 1)).seen).toEqual([0, 21]);
});

test('Tab and Backspace at the start of a paragraph', () => {
  expect(after(start({}), (from) => tab(from, at(from, '|ab'))).seen).toEqual([36, 0]);
  const both = start({ indentFirst: 20, indentFirstChars: 2, indentStart: 10, indentStartChars: 1 }), first = after(both, (from) => backspace(from, at(from, '|ab')));
  expect(first).toMatchObject({ props: { indentStart: 10, indentStartChars: 1 }, seen: [0, 12] });
  expect(after(start(first.props), (from) => backspace(from, at(from, '|ab'))).props).toEqual({});
});
