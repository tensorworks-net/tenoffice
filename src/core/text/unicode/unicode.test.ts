// A few of the rules, by example. test/unicode.corpus.ts runs all of Unicode's own tests.
import { describe, expect, test } from 'vitest';
import { bidiLevels, hasRightToLeft, mirrored, visualOrder } from './bidi.ts';
import { isWide, lineBreaks, MAY_BREAK, MUST_BREAK } from './line-break.ts';

const levels = (text: string, base?: 'ltr' | 'rtl') => [...bidiLevels(text, base).levels].join('');
const seen = (text: string, base?: 'ltr' | 'rtl') => visualOrder(bidiLevels(text, base).levels).map((i) => text[i]).join('');

describe('directions', () => {
  test('letters, numbers and what is between them', () => {
    expect(levels('ab אב 12 cd', 'ltr')).toBe('00011122000'.slice(0, 3) + '111' + '22' + '000');
    expect(levels('אב 12, 34 ab', 'rtl')).toBe('111221122122'.slice(0, 3) + '22' + '11' + '22' + '1' + '22');
  });
  test('the first letter decides, if nothing else does', () => {
    expect(bidiLevels('… אב ab').base).toBe(1);
    expect(bidiLevels('… ab אב').base).toBe(0);
  });
  test('brackets belong to what they enclose', () => expect(levels('אב (ab) גד', 'rtl')).toBe('1111221111'));
  test('isolates do not touch what is around them',
    () => expect(levels('a \u2067אב\u2069 b', 'ltr')).toBe('000110000'.slice(0, 3) + '11' + '000'));
  test('the order they are seen in', () => {
    expect(seen('ab אבג cd', 'ltr')).toBe('ab גבא cd');
    expect(seen('אב 12 ab', 'rtl')).toBe('ab 12 בא');
  });
  test('brackets are mirrored', () => {
    expect(String.fromCodePoint(mirrored(0x28), mirrored(0x5d), mirrored(0x61))).toBe(')[a');
    expect([hasRightToLeft('abc é 日'), hasRightToLeft('abc ש')]).toEqual([false, true]);
  });
});

describe('line breaks', () => {
  const places = (text: string, kind: number) => [...lineBreaks(text)].flatMap((value, i) => (i && value === kind ? [i] : []));
  test('may and must', () => {
    expect(places('a b\nc', MAY_BREAK)).toEqual([2]);
    expect(places('a b\nc', MUST_BREAK)).toEqual([4]);
  });
  test('numbers and emoji stay whole', () => {
    expect(places('$1,234.50 5%', MAY_BREAK)).toEqual([10]);
    expect(places('👨‍👩‍👧👍🏽', MAY_BREAK)).toEqual(['👨‍👩‍👧'.length]);
  });
  test('wide characters', () => expect(['日', 'か', 'ｱ', 'a', 'é'].map((char) => isWide(char.codePointAt(0)!))).toEqual([1, 1, 1, 0,
    0]));
});
