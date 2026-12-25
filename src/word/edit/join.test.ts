import { expect, test } from 'vitest';
import { plainText, type Paragraph } from '../../core/text/text.ts';
import { bookmark, bullets, footnote, heading, numbers, paragraph, section } from '../content.ts';
import { createDocument, LETTER, wordStyles, type NewDocument } from '../create.ts';
import { sectionOf, type WordDocument } from '../model.ts';
import { labelsOf } from '../resolve/index.ts';
import { allSections } from '../sections.ts';
import { validate } from './check.ts';
import { joinDocuments } from './join.ts';

const shown = ({ headers, ...document }: WordDocument): string[] => {
  let id: string | undefined;
  return allSections({ headers, ...document }).map((section) => plainText(headers[(id = section.headers?.default ?? id) ?? ''] ?? { blocks: [] }));
};
const doc = (text: string, more: NewDocument = {}): WordDocument => createDocument(text, more);

test('each begins on a new page, with the paper it has', () => {
  const joined = joinDocuments([doc('a\nb'), doc('c', { section: { ...LETTER, landscape: true, start: 'continuous' } }), doc('d')]);
  expect(plainText(joined.body)).toBe('a\nb\nc\nd');
  expect((joined.body.blocks as Paragraph[]).map(({ props }) => !!sectionOf(props))).toEqual([false, true, true, false]);
  expect(allSections(joined).map(({ landscape, start }) => [landscape, start])).toEqual([[undefined, undefined], [true, undefined], [undefined, undefined]]);
  expect(validate(joined)).toEqual([]);
});

test('headers do not go on into a document that has none, and what they share is there once', () => {
  const header = { blocks: [paragraph('H')] };
  const joined = joinDocuments([doc('a', { header }), doc('b', { header }), doc('c'), doc('d', { header: 'D' })]);
  expect(shown(joined)).toEqual(['H', 'H', '', 'D']);
  expect(Object.keys(joined.headers)).toHaveLength(3);
});

test('lists count from the start in each, and bullets are the same', () => {
  const one = createDocument([...numbers(['x', 'y'], { name: 'n' }), ...bullets(['z'])]), joined = joinDocuments([one, one, one]), labels = labelsOf(joined, joined.body)!;
  expect([...labels.paragraphs.values()].map(({ text }) => text)).toEqual(['1.', '2.', '\uf0b7', '1.', '2.', '\uf0b7', '1.', '2.', '\uf0b7']);
  expect([Object.keys(joined.lists).length, Object.keys(joined.listDefinitions).length]).toEqual([4, 2]);
});

test('numbers of headings begin again as well', () => {
  const levels = [{ start: 1, format: 'decimal', text: '%1.', style: 'Heading1' }];
  const parts = { listDefinitions: { h: { type: 'multilevel', levels } }, lists: { h: { definition: 'h' } }, styles: wordStyles({ Heading1: { paragraph: { list: { id: 'h', level: 0 } } } }) } as never;
  const one = createDocument([heading(1, 'A'), heading(1, 'B')], parts), joined = joinDocuments([one, one]);
  expect([...labelsOf(joined, joined.body)!.paragraphs.values()].map(({ text }) => text)).toEqual(['1.', '2.', '1.', '2.']);
});

test('styles that look different, notes and names come along', () => {
  const other = createDocument([heading(1, bookmark('here', 'B')), paragraph(['x', footnote('note')]), ...section('own', LETTER), 'end'], { styles: wordStyles({ Heading1: { character: { bold: true } } }) });
  const joined = joinDocuments([createDocument([heading(1, bookmark('here', 'A'))]), other]), [a, b] = joined.body.blocks as Paragraph[];
  expect(joined.styles[a!.props.style!]!.character?.bold).toBeUndefined();
  expect(joined.styles[b!.props.style!]!.character?.bold).toBe(true);
  expect(JSON.stringify(joined.body).match(/"name":"here"/g)).toHaveLength(1);
  expect(JSON.stringify(joined.body)).toContain('footnote');
  expect(validate(joined)).toEqual([]);
});

test('one stays what it is, and of none there is nothing to join', () => {
  const one = doc('a');
  expect(joinDocuments([one])).toBe(one);
  expect(() => joinDocuments([])).toThrow(RangeError);
});
