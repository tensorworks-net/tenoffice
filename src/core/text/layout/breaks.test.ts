import { describe, expect, test } from 'vitest';
import { LATE_BREAK, officeBreaks } from './breaks.ts';
import { lineBreakClassOf } from '../unicode/line-break.ts';

const cut = (text: string, rules: Parameters<typeof officeBreaks>[1] = {}): string => {
  const breaks = officeBreaks(text, rules);
  return [...text].reduce((out, char, i) => out + (i && breaks[i] ? '|' : '') + char, '');
};

describe('where lines may end', () => {
  test.each([
    ['one two  three', 'one |two  |three'],
    ['and/or this', 'and/or |this'],                         // Unicode has a break after the slash
    ['well-known COVID-19 -5 a--b', 'well-|known |COVID-|19 |-5 |a--|b'],
    ['a\u2014b c\u2013d', 'a\u2014|b |c\u2013|d'],
    ['http://www.example.com/a?b=c', 'http://www.example.com/a?b=c'],
    ['no\u00a0break sof\u00adt non\u2011breaking', 'no\u00a0break |sof\u00ad|t |non\u2011breaking'],
    ['zero\u200bwidth', 'zero\u200b|width'],
    ['(a) “b” c, d.', '(a) |“b” |c, |d.'],
    ['and / or : why ! ( no )', 'and |/ |or |: |why |! |( |no |)'], // Unicode has none here, and there is none in Writer
    ['20 °°C »»', '20 |°°C |»»'],
  ])('%s', (text, expected) => expect(cut(text)).toBe(expected));
  test('Tibetan and Ethiopic end lines at their points, Javanese after any syllable', () => {
    expect(cut('བོད་སྐད། ཡི')).toBe('བོད་|སྐད། |ཡི');
    expect(cut('ሰላም፡ዓለም')).toBe('ሰላም፡|ዓለም');
    expect(cut('ꦧꦱꦗꦮ')).toBe('ꦧ|ꦱ|ꦗ|ꦮ');
  });
  test('a document may have its own lists of what may not start or end a line', () => {
    expect(cut('日」本、（語ー）')).toBe('日」|本、|（語|ー）');
    expect(cut('日」本、（語ー）', { lineBreakRules: { notAtStart: '本」' } })).toBe('日」本|、|（語|ー|）');
    expect(cut('日」本、（語ー）', { lineBreakRules: { notAtEnd: '日' } })).toBe('日」|本、|（|語|ー）');
    expect(cut('one) (two', { lineBreakRules: { notAtStart: '」' } })).toBe('one) |(two');
  });
  test('small kana start a line unless the document is strict', () => {
    expect(cut('ちょっとー')).toBe('ち|ょ|っ|と|ー');
    expect(cut('ちょっとー', { lineBreakRules: { strict: true } })).toBe('ちょっ|とー');
    expect(cut('ちょっと、', { lineBreakRules: { strict: true, notAtStart: 'ょ' } })).toBe('ちょ|っ|と|、');
  });
  // As LibreOffice cuts them where all but the last letter fits. A slash (¦) is only for lines that have no other place.
  test.each([
    ['and/or', 'and/¦or'], ['what?yes no!yes', 'what?|yes |no!|yes'], ['one|two word…more', 'one||two |word…|more'],
    ['COVID-19 11-19 2020-01-02 A4-100 F-16', 'COVID-19 |11-|19 |2020-|01-|02 |A4-|100 |F-16'], ['well-known aa-1b', 'well-|known |aa-1b'],
    ['a=b&c x+y 50%off foo_bar a.b:c;d', 'a=b&c |x+y |50%off |foo_bar |a.b:c;d'], ['http://a.b/c', 'http://¦a.b/¦c'], ['x /a / b', 'x |/¦a |/ |b'],
  ])('text from LibreOffice: %s', (text, expected) => {
    const breaks = officeBreaks(text, { compatibility: { breaks: 'unicode' } });
    expect([...text].reduce((out, char, i) => out + (i && breaks[i] ? breaks[i] === LATE_BREAK ? '¦' : '|' : '') + char, '')).toBe(expected);
  });
});

test('text that Word compresses ends no line after hyphens and dashes', () =>
  expect(cut('well-known a\u2014b c\u2013d e- f g\u00adh', { compatibility: { breaks: 'spaces' } })).toBe('well-known |a\u2014b |c\u2013d |e- |f |g\u00ad|h'));

describe('in East Asian text', () => {
  test('anywhere but before closing punctuation and after opening', () => expect(cut('「日本」、語。')).toBe('「日|本」、|語。'));
  test('small letters of Japanese may start a line', () => expect(cut('キャット')).toBe('キ|ャ|ッ|ト'));
  test('between scripts', () => expect(cut('日本word語')).toBe('日|本|word|語'));
  test('Korean ends lines at spaces, unless words may break', () => {
    expect(cut('한국어 문장')).toBe('한국어 |문장');
    expect(cut('한국어 문장', { wordWrap: false })).toBe('한|국|어 |문|장');
  });
  test('without its rules, anywhere', () => expect(cut('「日」、', { eastAsianLineBreak: false })).toBe('「|日|」|、'));
  test('Latin words in it may break too if asked', () => expect(cut('日abc', { wordWrap: false })).toBe('日|a|b|c'));
});

describe('by the language of the text, as in Word', () => {
  const cutIn = (language: string | undefined, text: string, own: object = {}): string => {
    const breaks = officeBreaks(text, { lineBreakRules: { byLanguage: true, ...own } }, undefined, () => language);
    return [...text].reduce((out, char, i) => out + (i && breaks[i] ? '|' : '') + char, '');
  };
  test.each([
    ['ja-JP', '日「本、語。々ー', '日|「本、|語。々|ー'], ['ja-JP', '日…本（1）語', '日|…|本|（1）|語'],
    ['zh-CN', '日「本、語。々', '日|「本、|語。|々'], ['zh-CN', '日…本℃・', '日…|本℃|・'], ['zh-TW', '日…本℃・', '日…|本|℃|・'],
    ['ko-KR', '日「本、語。', '日|「|本|、|語|。'], ['en-US', '日！本(語)', '日|！|本|(|語|)'], [undefined, '日。', '日|。'],
    ['ko-KR', '한국어。 문장, abc', '한국어。 |문장, |abc'], ['en-US', '日\u00a0本 one, two', '日\u00a0本 |one, |two'],
  ])('%s: %s', (language, text, expected) => expect(cutIn(language, text)).toBe(expected));
  test('small kana start a line unless the document is strict, which is a matter of Japanese', () => {
    expect([cutIn('ja-JP', 'ちょー'), cutIn('ja-JP', 'ちょー', { strict: true }), cutIn('zh-CN', 'ちょー', { strict: true })]).toEqual(['ち|ょ|ー', 'ちょー', 'ち|ょ|ー']);
  });
  test('lists of the document are for one language, and not for strict ones', () => {
    const own = { language: 'ja-JP', notAtStart: '本' };
    expect([cutIn('ja-JP', '日本、「語', own), cutIn('zh-CN', '日本、「語', own), cutIn('ja-JP', '日本、「語', { ...own, strict: true })]).toEqual(['日本|、|「語', '日|本、|「語', '日|本、|「語']);
  });
});

describe('PowerPoint line break lists', () => {
  const stops = (text: string, language: string, custom?: string): number[] => {
    const lineBreakRules = { byLanguage: 'powerPoint' as const, ...(custom && { language: custom, notAtStart: '𠮷', notAtEnd: '𠮸' }) };
    return Array.from(officeBreaks(text, { lineBreakRules, wordWrap: false }, undefined, () => language));
  };
  test('the rules differ from Word and a Chinese dot can be prohibited on both sides', () => {
    expect(stops('日¢本℃月', 'ja-JP')).toEqual([0, 1, 1, 0, 1]);
    expect(stops('日·本℃月', 'zh-CN')).toEqual([0, 0, 0, 1, 1]);
    expect(stops('日·本℃月', 'zh-TW')).toEqual([0, 0, 1, 1, 1]);
    expect(stops('日·本℃月', 'ko-KR')).toEqual([0, 1, 1, 0, 1]);
  });
  test('custom character lists include supplementary ideographs and apply to related locales', () => {
    expect(stops('日𠮷𠮸月', 'zh-SG', 'zh-CN')).toEqual([0, 0, 0, 1, 0, 0]);
    expect(stops('日𠮷𠮸月', 'zh-HK', 'zh-TW')).toEqual([0, 0, 0, 1, 0, 0]);
    expect(stops('日𠮷𠮸月', 'zh-HK', 'zh-CN')).toEqual([0, 1, 0, 1, 0, 1]);
    expect(stops('日𠮷𠮸月', 'ko-KR', 'ko-KR')).toEqual([0, 0, 0, 1, 0, 0]);
  });
});

test('the language lists alone give the same breaks as a full pass over wide letters', () => {
  const languages = ['ja-JP', 'zh-CN', 'zh-HK', 'ko-KR', 'en-US'], language = (i: number) => languages[Math.floor(i / 3) % languages.length];
  for (const byLanguage of [true, 'powerPoint'] as const) for (const text of ['日両。、ぁぃ「形」カタカナ語標。', '月曜；！漢字、漢字。月（火）山口町', '𠮷林山。\u3000日本、漢字\n火木金']) {
    const lists = { byLanguage, language: 'zh-CN', notAtStart: 'ぁ形', notAtEnd: '漢木' };
    const expected = officeBreaks(text, { lineBreakRules: lists }, (code) => lineBreakClassOf(code), language);
    for (let i = 0; i < 2; i++) expect(officeBreaks(text, { lineBreakRules: lists }, undefined, language)).toEqual(expected);
  }
});

describe('in scripts that do not mark words', () => {
  test('Thai is cut by a dictionary', () => expect(cut('ภาษาไทยง่าย')).toBe('ภาษา|ไทย|ง่าย'));
  test('Thai in Word uses the spaces in the file, including zero-width ones', () => {
    const word = { compatibility: { breaks: 'word' } } as const;
    expect(cut('ภาษาไทยง่าย ภาษาไทย', word)).toBe('ภาษาไทยง่าย |ภาษาไทย');
    expect(cut('ภาษาไทย\u200bง่าย', word)).toBe('ภาษาไทย\u200b|ง่าย');
    expect(cut('ภาษาไทยง่าย', { compatibility: { breaks: 'unicode' } })).toBe('ภาษา|ไทย|ง่าย');
  });
  test('and mixed with others', () => expect(cut('abc ภาษาไทย')).toBe('abc |ภาษา|ไทย'));
});
