import { describe, expect, test } from 'vitest';
import { hyphenation, hyphenator } from './hyphenation.ts';

// The patterns of Liang's thesis that apply to its example.
const HYPHENATION = 'hy3ph he2n hena4 hen5at 1na n2at 1tio 2io';
const divided = (word: string, places: readonly number[]) =>
  [0, ...places].map((place, i) => word.slice(place, places[i])).join('-');

describe('hyphenation', () => {
  test('the largest number at each place decides',
    () => expect(divided('hyphenation', hyphenator({ patterns: HYPHENATION })('hyphenation'))).toBe('hy-phen-ation'));
  test('capitals do not matter', () => expect(hyphenator({ patterns: HYPHENATION })('Hyphenation')).toEqual([2, 6]));
  test('patterns may be bound to the ends of a word', () => {
    const divide = hyphenator({ patterns: '.ab1c d1e. 1x', left: 1, right: 1 });
    expect(divide('abcde')).toEqual([2, 4]);
    expect(divide('zabcdez')).toEqual([]);
  });
  test('some letters stay together at both ends', () => {
    expect(hyphenator({ patterns: '1a' })('aaaaaaa')).toEqual([2, 3, 4]);
    expect(hyphenator({ patterns: '1a', left: 3, right: 1 })('aaaaaaa')).toEqual([3, 4, 5, 6]);
  });
  test('exceptions come first', () => expect(hyphenator({ patterns: '1a', exceptions: 'ta-ble' })('table')).toEqual([2]));
  test('the files of LibreOffice', () => {
    const divide = hyphenator({ patterns: 'UTF-8\nLEFTHYPHENMIN 1\nRIGHTHYPHENMIN 2\nCOMPOUNDLEFTHYPHENMIN 5\nNEXTLEVEL\n% a comment\n1a\nf1f/ff=f,1,2\n' });
    expect(divide('baaaf')).toEqual([1, 2, 3]);
  });
  test('the files of TeX', () => {
    const divide = hyphenator({ patterns: '% hyphenmins:\n%     typesetting:\n%         left:  1\n%         right: 2\n\\patterns{ % x1x\n1a\n}\n\\hyphenation{\nxa-axa\n}\n' });
    expect([divide('baaa'), divide('xaaxa')]).toEqual([[1, 2], [2]]);
  });
  test('a dictionary may come later', () => {
    let patterns: { patterns: string } | undefined;
    const hyphenate = hyphenation({ en: () => patterns });
    expect(hyphenate('xxaxx')).toEqual([]);
    patterns = { patterns: '1a' };
    expect(hyphenate('xxaxx', 'en-US')).toEqual([2]);
  });
  test('each language has its dictionary, asked for when it is needed', () => {
    let asked = 0;
    const hyphenate = hyphenation({ en: { patterns: '1a' }, 'de-CH': () => { asked++; return { patterns: '1b' }; } });
    expect(hyphenate('xxaxx', 'en-GB')).toEqual([2]);
    expect(asked).toBe(0);
    expect(hyphenate('xxbxx', 'de-ch')).toEqual([2]);
    hyphenate('xxbbxx', 'de-CH');
    expect(asked).toBe(1);
    expect(hyphenate('xxbxx', 'de-DE')).toEqual([]);
    expect(hyphenate('xxbxx', 'de-CH-1901')).toEqual([2]);
  });
});
