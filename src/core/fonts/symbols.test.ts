import { expect, test } from 'vitest';
import { isSymbolFont, symbolText } from './symbols.ts';

test('bullets of Wingdings and Symbol become characters that other fonts have', () => {
  expect(symbolText('Wingdings', '\uf0a7\uf0d8\uf0fc\uf06c\uf076')).toBe('▪➢✔●❖');
  expect(symbolText('Symbol', '\uf0b7')).toBe('•');
  expect(symbolText('Wingdings 2', '\uf052')).toBe('☑');
});

test('codes may be written as letters, moved to the private use area, or as Windows text', () => {
  expect(symbolText('Wingdings', 'J')).toBe('☺');
  expect(symbolText('symbol', 'abg')).toBe('αβγ');
  expect(symbolText('Wingdings', '\u0178')).toBe('•');   // 0x9F, read as Ÿ
});

test('what is not known stays', () => {
  expect(symbolText('Wingdings', '漢')).toBe('漢');
  expect(isSymbolFont('Arial')).toBe(false);
  expect(isSymbolFont('WEBDINGS')).toBe(true);
});
