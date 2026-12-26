import { expect, test } from 'vitest';
import { select, type TextSelection } from '../../core/text/edit/index.ts';
import { paragraph, run, type Paragraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { definitionOf } from '../resolve/index.ts';
import { formatText } from './format.ts';
import { CAPITALS, EMPHASIS, INPUT_RULES, inputRule, replacing, type InputRule } from './input-rules.ts';
import { listAt } from './lists.ts';
import { done, document, shown } from './testing.ts';
import { enter, typeText } from './text.ts';

// Letter by letter, as from a keyboard.
function type(letters: string, start = document(''), rules?: readonly InputRule[]): { document: WordDocument; selection: TextSelection } {
  const offset = shown(start).length;
  let state: { document: WordDocument; selection: TextSelection } = { document: start, selection: { anchor: { path: ['body'], offset }, focus: { path: ['body'], offset } } };
  for (const letter of letters) {
    state = done(state.document, letter === '\n' ? enter(state.document, state.selection) : typeText(state.document, state.selection, letter));
    const edit = inputRule(state.document, state.selection, rules);
    if (edit) state = done(state.document, edit);
  }
  return state;
}
const typed = (letters: string, start?: WordDocument): string => shown(type(letters, start).document);
const kinds = ({ body: { blocks }, ...document }: WordDocument): (string | undefined)[] => blocks.map((block) => {
  const list = listAt({ ...document, body: { blocks } }, (block as Paragraph).props);
  return list && `${list.format.format} ${list.format.text}`;
});

test('signs at the start of a paragraph make lists', () => {
  const bullets = type('* a\nb');
  expect([shown(bullets.document), kinds(bullets.document)[0]?.slice(0, 6), kinds(bullets.document)[1]?.slice(0, 6)]).toEqual(['a\nb', 'bullet', 'bullet']);
  expect(kinds(type('- a').document)).toEqual(['bullet -']);
  expect(kinds(type('1. a').document)).toEqual(['decimal %1.']);
  expect(kinds(type('(a) x').document)).toEqual(['lowerLetter (%1)']);
  const roman = type('i) x').document;
  expect(definitionOf(roman, Object.keys(roman.lists)[0]!)!.levels[0]).toMatchObject({ format: 'lowerRoman', text: '%1)' });
  expect(typed('5. a')).toBe('5. a');
  expect(typed('a * b')).toBe('a * b');
});

test('an item of a list begins like the one before it, up to the same sign', () => {
  const bold = (text: string, rest: string) => { const { document: listed } = type(`- ${text}${rest}`); return done(listed, formatText(listed, select(['body'], 0, text.length), { bold: true })).document; };
  const looks = (start: WordDocument, letters: string) => (type(letters, start).document.body.blocks[1] as Paragraph).content.map(({ text, props }) => [text, props.bold ?? false]);
  expect(looks(bold('Size:', ' how large'), '\nColor: which')).toEqual([['Color:', true], [' which', false]]);
  expect(looks(bold('Size', ' - how large'), '\nColor - which')).toEqual([['Color \u2013', true], [' which', false]]);
  expect(looks(bold('Size', ' of all'), '\nColor: which')).toEqual([['Color: which', false]]); // no sign that ends it
  const plain = document([paragraph([run('Size:', { bold: true }), run(' how large')])]);
  expect(looks(plain, '\nColor:')).toEqual([['Color:', false]]);
});

test('letters', () => {
  expect(typed('a--b c - d...')).toBe('a\u2014b c \u2013 d\u2026');
  expect(typed('(c) x --> y 1/2 11/2 ')).toBe('\u00a9 x \u2192 y \u00bd 11/2 ');
  expect(typed('"it\'s" (\'a\')')).toBe('\u201cit\u2019s\u201d (\u2018a\u2019)');
});

test('quotes are those of the language', () => {
  const german = document('', { defaults: { character: { language: 'de-DE' }, paragraph: {} } });
  expect(typed('"ja"', german)).toBe('\u201eja\u201c');
});

test('ordinals are raised', () => {
  expect((type('the 1st of 11st').document.body.blocks[0] as Paragraph).content.map(({ text, props }) => [text, props.script])).toEqual([['the 1', undefined], ['st', 'super'], [' of 11st', undefined]]);
});

test('addresses become links, without the full stop after them', () => {
  const { content } = type('see www.example.org/a. Or a.b@example.org\n').document.body.blocks[0] as Paragraph;
  expect(content.map(({ text, props }) => [text, props.link?.url])).toEqual([['see ', undefined], ['www.example.org/a', 'http://www.example.org/a'], ['. Or ', undefined], ['a.b@example.org', 'mailto:a.b@example.org']]);
});

test('three dashes and Enter draw a line', () => {
  const { document: after, selection } = type('a\n---\nb');
  expect(shown(after)).toBe('a\n\nb');
  expect((after.body.blocks[1] as Paragraph).props.borderBottom?.style).toBe('single');
  expect([selection.focus.offset, (after.body.blocks[2] as Paragraph).props.borderBottom]).toEqual([4, undefined]);
});

test('no list in a list, and formatting stays', () => {
  expect(typed('* - a')).toBe('- a');
  const bold = document([paragraph([run('a--', { bold: true })])]);
  expect((type('b', bold).document.body.blocks[0] as Paragraph).content).toEqual([run('a\u2014b', { bold: true })]);
});

test('capitals, for those who want them', () => {
  const written = (letters: string): string => shown(type(letters, undefined, [...INPUT_RULES, ...CAPITALS]).document);
  expect(written('hello you. are you? "yes," she said! and\nthen ')).toBe('Hello you. Are you? \u201cYes,\u201d she said! And\nThen ');
  expect(written('see e.g. this, approx. that, on 3. may, and... more ')).toBe('See e.g. this, approx. that, on 3. may, and\u2026 more ');
  expect(written('iPhone and www.a.example ')).toBe('iPhone and www.a.example ');
  expect(written('THe IDs i have, i\u2019m ')).toBe('The IDs I have, I\u2019m ');
});

test('words in place of others', () => {
  const rules = [replacing({ teh: 'the', dont: 'don\u2019t', tbd: 'to be done' })];
  expect(shown(type('Teh cat, teh dog. I dont. Tbd ', undefined, rules).document)).toBe('The cat, the dog. I don\u2019t. To be done ');
  expect(shown(type('constructor steh ', undefined, rules).document)).toBe('constructor steh ');
});

test('stars and lines around words, for those who want them', () => {
  const looks = (letters: string) => (type(letters, undefined, EMPHASIS).document.body.blocks[0] as Paragraph).content.map(({ text, props: { bold, italic } }) => `${text}${bold ? '!' : ''}${italic ? '/' : ''}`);
  expect(looks('a *b c* d')).toEqual(['a ', 'b c!', ' d']);
  expect(looks('_a_ snake_case_x 2*3*4 * b *')).toEqual(['a/', ' snake_case_x 2*3*4 * b *']);
});
