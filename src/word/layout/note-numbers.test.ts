import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { Note, WordDocument } from '../model.ts';
import { NoteNumbers } from './note-numbers.ts';
import { sectionsOf } from './sections.ts';
import { wordDocument } from './testing.ts';

const note = (text: string, type: Note['type'] = 'footnote'): Note => ({ type, content: richText([paragraph([run(text)])]) });
const props = {}; // which typing leaves as they are
const withNotes = (text: string, ...notes: Note[]): Block => paragraph([run(text), ...notes.map((one) => embedded(one))], props);
const counted = (blocks: readonly Block[], all = false): NoteNumbers => {
  const document: WordDocument = wordDocument(blocks);
  return new NoteNumbers(document, sectionsOf(document), all);
};
const [a, b, c] = [note('a'), note('b'), note('c')];

test('typing beside a footnote or in one changes no numbers, and the new note has the one of the old', () => {
  const before = [withNotes('one', a), withNotes('two', b, c)], numbers = counted(before), other = note('b, longer');
  expect(numbers.holdsFor(before, [withNotes('one more', a), before[1]!])).toBe(true);
  expect(numbers.holdsFor(before, [before[0]!, withNotes('two', other, c)])).toBe(true);
  expect([a, b, other, c].map((one) => numbers.numberOf(one))).toEqual(['1', '2', '2', '3']);
});

test('notes that come, go, change places or stand at the end are counted again', () => {
  const before = [withNotes('one', a), withNotes('two', b, c)], numbers = counted(before), last = [withNotes('one', note('z', 'endnote'))];
  for (const now of [withNotes('two', b), withNotes('two', c, b), withNotes('two', b, c, note('d')), withNotes('two', { ...b, mark: '*' }, c), withNotes('two', note('e', 'endnote'), c)])
    expect(numbers.holdsFor(before, [before[0]!, now])).toBe(false);
  expect(numbers.holdsFor(before, before.slice(1))).toBe(false);
  expect([a, b, c].map((one) => numbers.numberOf(one))).toEqual(['1', '2', '3']);
  expect(counted(last).holdsFor(last, [withNotes('one more', ...[note('z', 'endnote')])])).toBe(false);
  expect(counted(before, true).holdsFor(before, [withNotes('one more', a), before[1]!])).toBe(false);
});
