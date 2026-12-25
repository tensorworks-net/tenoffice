import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run } from '../../core/text/text.ts';
import { statisticsOf } from './statistics.ts';
import { at, document, table } from './testing.ts';

test('words, characters, paragraphs and tables, with and without notes', () => {
  const text = document([paragraph([run('Two words'), embedded({ type: 'footnote', content: richText('in a note') } as never), run('.')]), paragraph(''), table([['one cell', 'x']])]);
  expect(statisticsOf(text)).toEqual({ words: 8, characters: 24, withSpaces: 28, paragraphs: 4, tables: 1, objects: 0 });
  expect(statisticsOf(text, { within: false })).toEqual({ words: 5, characters: 17, withSpaces: 19, paragraphs: 3, tables: 1, objects: 0 });
});

test('of a selection, and in Chinese every character', () => {
  const text = document('one two\nthree 漢字 four');
  expect(statisticsOf(text, { selection: at(text, 't[wo', 'three 漢]字') })).toMatchObject({ words: 3, characters: 8, paragraphs: 2 });
});

test('what has been deleted does not count', () => {
  expect(statisticsOf(document([paragraph([run('stays'), run(' gone', { deleted: {} })])])).words).toBe(1);
});
