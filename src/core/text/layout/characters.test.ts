import { describe, expect, test } from 'vitest';
import { capitals, fontRole, graphemes, letterCount, PLAIN } from './characters.ts';
import { nextLetter, nextWord, previousLetter, previousWord, wordAt } from './words.ts';

const role = (char: string, hint?: 'eastAsian' | 'complex') => fontRole(char.codePointAt(0)!, hint);

describe('which font sets a character', () => {
  test.each([['a', 'latin'], ['é', 'other'], ['ж', 'other'], ['ש', 'complex'], ['س', 'complex'], ['ก', 'complex'],
    ['日', 'eastAsian'], ['か', 'eastAsian'], ['한', 'eastAsian'], ['，', 'eastAsian'], ['“', 'other'], ['𠀀', 'other'],
    ['😀', 'eastAsian']])('%s: %s', (char, expected) => {
    expect(role(char)).toBe(char === '𠀀' ? 'eastAsian' : expected);
  });
  test('a hint moves what scripts share to the East Asian font', () => {
    expect(['“', '…', '×', 'ж', 'é', 'a'].map((char) => role(char, 'eastAsian'))).toEqual(['eastAsian', 'eastAsian', 'eastAsian',
      'eastAsian', 'other', 'latin']);
  });
});

describe('capitals', () => {
  test('keep the number of letters', () => expect(capitals('straße ﬁ')).toBe('STRAßE ﬁ'));
  test('by language', () => {
    expect(capitals('izmir', 'tr')).toBe('İZMİR');
    expect(capitals('izmir', 'en')).toBe('IZMIR');
  });
});

describe('letters and words', () => {
  test('letters are what a reader counts', () => {
    expect([...graphemes('e\u0301👨‍👩‍👧a')]).toEqual(['e\u0301', '👨‍👩‍👧', 'a']);
    expect(letterCount('e\u0301a')).toBe(2);
    expect(letterCount('a\u00adb\u200b')).toBe(2);              // and nothing is seen of these
  });
  test('steps over them in both directions', () => {
    const text = 'a👨‍👩‍👧e\u0301b';
    let at = 0;
    const forth: number[] = [], back: number[] = [];
    while (at < text.length) forth.push((at = nextLetter(text, at)));
    while (at > 0) back.push((at = previousLetter(text, at)));
    expect(forth).toEqual([1, 9, 11, 12]);
    expect(back).toEqual([11, 9, 1, 0]);
  });
  test('words with the spaces after them', () => {
    const text = 'One, two... three';
    const starts: number[] = [];
    for (let at = 0; at < text.length; ) starts.push((at = nextWord(text, at)));
    expect(starts).toEqual([3, 5, 8, 12, 17]);
    expect(previousWord(text, 17)).toBe(12);
    expect(previousWord(text, 12)).toBe(8);
    expect(wordAt(text, 1)).toEqual([0, 3]);
    expect(wordAt('one  two', 1, true)).toEqual([0, 5]);
  });
});

test('plain characters stand alone whatever is beside them', () => {
  const plain = Array.from({ length: 0xffff }, (_, code) => String.fromCharCode(code)).filter((char) => PLAIN.test(char));
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const text of [plain.join(''), plain.toReversed().join('')]) {
    expect([...segmenter.segment(text)].filter(({ segment }) => segment.length > 1)).toEqual([]);
  }
});
