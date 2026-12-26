import { expect, test } from 'vitest';
import { applyAll } from '../../document/op.ts';
import { embedded, paragraph, plainText, richText, run, type Embed, type RichText } from '../text.ts';
import { deleteSelection } from './delete.ts';
import { select, type TextSelection } from './selection.ts';
import { isWords, putWords, selectGap, spacesFor } from './spacing.ts';
import { typeText } from './type.ts';

// 'one [two] three', with what is selected in brackets.
const given = (said: string): { readonly document: { readonly text: RichText }; readonly from: number; readonly to: number } => {
  const from = said.indexOf('['), to = said.indexOf(']') - 1, letters = said.replace(/[[\]]/g, '');
  return { document: { text: richText(letters) }, from, to };
};

const deleteWords = (document: unknown, selection: TextSelection) => deleteSelection(document, selectGap(document, selection));

test.each([
  ['one [two] three', true], ['one [two ]three', true], ['one t[wo] three', false], ['one [tw]o', false], ['one [,] two', false], ['I [don]\u2019t', false], ['\u2018[so]\u2019 it is', true], ['one [two\nthree] four', false], ['[one two] three', true],
])('%s: whether these are words, %s', (said, expected) => {
  const { document, from, to } = given(said);
  expect(isWords(document.text, from, to)).toBe(expected);
});

test.each([
  ['one [two] three', 'one three'], ['one [two], three', 'one, three'], ['one [two ]three', 'one three'], ['one [two]', 'one'], ['[one] two', 'two'], ['([one] two)', '( two)'], ['one t[wo] three', 'one t three'], ['one [two\nthree] four', 'one  four'],
  ['a [\u4e2d]\u6587', 'a \u6587'],
])('%s without them is %s', (said, expected) => {
  const { document, from, to } = given(said), { ops } = deleteWords(document, select(['text'], from, to));
  expect(plainText(applyAll(document, ops).text)).toBe(expected);
});

test.each([
  ['slide[]', 'Hello ', 'slide Hello'], ['slide [] show', 'Hello ', 'slide Hello show'], ['slide[] show', 'my', 'slide my show'], ['[]slide', 'my', 'my slide'], ['sl[]ide', 'my', 'slmyide'], ['one[], two', 'more', 'one more, two'],
  ['one.[]', 'Two', 'one. Two'], ['([])', 'so', '(so)'], ['well-[]', 'known', 'well-known'], ['one []two[] three'.replace('[]two[]', '[two]'), '2', 'one 2 three'], ['\u4e2d\u6587[]', '\u5b57', '\u4e2d\u6587\u5b57'], ['one []', '  ', 'one   '],
])('into %s goes "%s" as %s', (said, words, expected) => {
  const { document, from, to } = given(said);
  const { ops } = putWords(document, select(['text'], from, to), words, (document, selection, skip, keep) => typeText(document, selection, words.slice(skip, skip + keep)));
  expect(plainText(applyAll(document, ops).text)).toBe(expected);
});

test('a space beyond a marker stays, and one next to a link is not of it', () => {
  const marked = { blocks: [paragraph([run('one '), embedded({ type: 'bookmarkStart', id: 'a', name: 'a' } as Embed), run('two'), embedded({ type: 'bookmarkEnd', id: 'a' } as Embed)])] };
  expect(plainText(applyAll({ text: marked }, deleteWords({ text: marked }, select(['text'], 5, 8)).ops).text, () => '')).toBe('one ');
  const linked = { text: { blocks: [paragraph([run('one', { link: { url: 'http://a' } })])] } };
  expect(applyAll(linked, putWords(linked, select(['text'], 3), 'two', (document, selection) => typeText(document, selection, 'two')).ops).text.blocks[0]).toMatchObject({ content: [{ text: 'one', props: { link: {} } }, { text: ' two', props: {} }] });
});

test('spaces are said apart from what is put in', () => {
  expect(spacesFor(richText('ab'), 2, ' cd ')).toEqual({ before: ' ', after: '', skip: 1, keep: 2 });
});
