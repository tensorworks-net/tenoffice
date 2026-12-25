import { describe, expect, test } from 'vitest';
import { LATE_BREAK, officeBreaks } from './breaks.ts';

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

describe('in scripts that do not mark words', () => {
  test('Thai is cut by a dictionary', () => expect(cut('ภาษาไทยง่าย')).toBe('ภาษา|ไทย|ง่าย'));
  test('and mixed with others', () => expect(cut('abc ภาษาไทย')).toBe('abc |ภาษา|ไทย'));
});
