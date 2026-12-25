import { describe, expect, it } from 'vitest';
import { codepageOfLanguage, languageId, languageTag } from './languages.ts';

describe('language numbers', () => {
  it('go to tags and back', () => {
    expect(languageTag(0x409)).toBe('en-US');
    expect(languageId('pt-BR')).toBe(0x416);
  });
  it('fall back to the language alone', () => {
    expect(languageTag(0xfc07)).toBe('de-DE');
    expect(languageId('de')).toBe(0x407);
    expect(languageId('en-XX')).toBe(0x409);
    expect(languageTag(0)).toBeUndefined();
  });
  it('have a code page', () => {
    expect([0x419, 0x411, 0x404, 0x81a, 0x409].map(codepageOfLanguage)).toEqual([1251, 932, 950, 1250, 1252]);
  });
});
