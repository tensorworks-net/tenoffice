import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import type { FontFile } from '../fonts/font-file.ts';
import { decodeBytes, glyphText, symbolCharacters } from './charsets.ts';

test('bytes are read in the encoding of the font', () => {
  expect(decodeBytes(Uint8Array.of(0x80, 0xe4), 0).text).toBe('€ä');
  expect(decodeBytes(Uint8Array.of(0xcf, 0xf0), 204).text).toBe('Пр');
  expect(decodeBytes(Uint8Array.of(0x8e), 77).text).toBe('é');
});

test('two bytes may be one character, whose place is that of the first', () => {
  expect(decodeBytes(Uint8Array.of(0x41, 0x82, 0xa0, 0xb1, 0x42), 128)).toEqual({ text: 'AあｱB', from: [0, 1, 3, 4, 5] });
  expect(decodeBytes(Uint8Array.of(0xd6, 0xd0, 0x31), 134)).toEqual({ text: '中1', from: [0, 2, 3] });
  expect(decodeBytes(Uint8Array.of(0xd6), 134).from).toEqual([0, 1]);
});

test('characters of symbol fonts are in a range of their own', () => {
  expect(decodeBytes(Uint8Array.of(0x61), 2).text).toBe('\uf061');
  expect(symbolCharacters('a\n\uf062')).toBe('\uf061\n\uf062');
});

test('glyphs are in the order that Apple gave them, but in some fonts', () => {
  expect(glyphText('\u0024\u0044\u0003\u006c\u00b2\u00e4\u1000', 'Arial', fixedFonts())).toBe('Aa ä–Š ');
  expect(glyphText('\u0024\u0003', 'Calibri', fixedFonts())).toBe('  ');
  expect(glyphText(String.fromCharCode(4666, 3495, 1747, 1753, 5000), 'Cambria Math', fixedFonts())).toBe('(√⎧⎭ ');
});

test('a font that is here tells itself what its glyphs are', () => {
  const file = { glyph: (code: number) => (code === 0x416 ? 7 : 0) } as unknown as FontFile;
  expect(glyphText('\u0007\u0024', 'Calibri', { ...fixedFonts(), file: () => file })).toBe('Ж ');
});
