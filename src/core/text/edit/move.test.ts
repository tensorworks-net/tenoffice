import { describe, expect, test } from 'vitest';
import { parse, show } from '../../../../test/notation.ts';
import { paragraph, richText, type Embed } from '../text.ts';
import { move, selectAll, selectParagraphs, selectWord, type Direction, type Unit } from './move.ts';
import { caret, rangeOf, type TextSelection } from './selection.ts';

const go = (before: string, unit: Unit, direction: Direction, extend = false): string => {
  const { text, selection } = parse(before);
  return show(text, move(text, selection, unit, direction, extend));
};
const choose = (before: string, command: (document: unknown, selection: TextSelection) => TextSelection): string => {
  const { text, selection } = parse(before);
  return show(text, command(text, selection));
};

describe('moving', () => {
  test.each<[string, Unit, Direction, string]>([
    ['a|bc\n', 'letter', 1, 'ab|c\n'],
    ['ab|c\n', 'letter', -1, 'a|bc\n'],
    ['a|👍🏽c\n', 'letter', 1, 'a👍🏽|c\n'],
    ['a|\nb\n', 'letter', 1, 'a\n|b\n'],
    ['a\n|b\n', 'letter', -1, 'a|\nb\n'],
    ['a|\n#b\n', 'letter', 1, 'a\n#|b\n'],
    ['a\n#|b\n', 'letter', -1, 'a|\n#b\n'],
    ['a|{b}c\n', 'letter', 1, 'a{b|}c\n'],
    ['a{b}|c\n', 'letter', -1, 'a{|b}c\n'],
    ['a|\n»\n', 'letter', 1, 'a\n»|\n'],
    ['a|\n', 'letter', 1, 'a|\n'],
    ['|a\n', 'letter', -1, '|a\n'],
    ['o|ne two\n', 'word', 1, 'one |two\n'],
    ['one tw|o\n', 'word', -1, 'one |two\n'],
    ['o{n|e} two\n', 'word', -1, '|o{ne} two\n'],
    ['one|\ntwo\n', 'word', 1, 'one\n|two\n'],
    ['ab|c\nd\n', 'paragraph', 1, 'abc|\nd\n'],
    ['ab|c\nd\n', 'paragraph', -1, '|abc\nd\n'],
    ['ab|c\nd\n', 'text', 1, 'abc\nd|\n'],
    ['ab\nc|d\n', 'text', -1, '|ab\ncd\n'],
  ])('%j by a %s, %i: %j', (before, unit, direction, after) => expect(go(before, unit, direction)).toBe(after));

  test('extending keeps the other end', () => {
    expect(go('a[b]cd\n', 'letter', 1, true)).toBe('a[bc]d\n');
    expect(go('a[b]cd\n', 'letter', -1, true)).toBe('a|bcd\n');
    expect(go('a|bcd\n', 'letter', -1, true)).toBe(']a[bcd\n');
  });
  test('a selection is left at its end', () => {
    expect(go('a[bc]d\n', 'letter', 1)).toBe('abc|d\n');
    expect(go('a[bc]d\n', 'letter', -1)).toBe('a|bcd\n');
    expect(go('a]bc[d\n', 'letter', 1)).toBe('abc|d\n');
  });
});

describe('selecting', () => {
  test.each<[string, typeof selectAll, string]>([
    ['one t|wo x\n', selectWord, 'one [two] x\n'],
    ['one {t|wo} x\n', selectWord, 'one {[two]} x\n'],
    ['a|b\ncd\n', selectParagraphs, '[ab\n]cd\n'],
    ['ab\nc|d\n', selectParagraphs, 'ab\n[cd]\n'],
    ['a[b\n]cd\n', selectParagraphs, '[ab\n]cd\n'],
    ['a|b\n#c\n»', selectAll, '[ab\n#c]\n»'],
  ])('%j', (before, command, after) => expect(choose(before, command)).toBe(after));
});

test('the range between places in different texts is in the text they share', () => {
  const box = (text: string): Embed & { block: true } => ({ type: 'box', block: true, inner: richText(text) }) as never;
  const document = { body: richText([paragraph('ab'), box('cd'), paragraph('ef'), box('gh')]) };
  const inside = (offset: number, at: number) => ({ path: ['body', offset, 'inner'], offset: at });
  expect(rangeOf(document, { anchor: { path: ['body'], offset: 1 }, focus: inside(3, 1) })).toEqual({ path: ['body'], from: 1, to: 4 });
  expect(rangeOf(document, { anchor: { path: ['body'], offset: 6 }, focus: inside(3, 1) })).toEqual({ path: ['body'], from: 3, to: 6 });
  expect(rangeOf(document, { anchor: inside(7, 0), focus: inside(3, 1) })).toEqual({ path: ['body'], from: 3, to: 8 });
  expect(rangeOf(document, { anchor: inside(3, 2), focus: inside(3, 1) })).toEqual({ path: ['body', 3, 'inner'], from: 1, to: 2 });
  expect(rangeOf(document, caret(['body'], 1))).toEqual({ path: ['body'], from: 1, to: 1 });
});
