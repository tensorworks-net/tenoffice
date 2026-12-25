import { expect, test } from 'vitest';
import { pathBounds } from '../paint/bounds.ts';
import { symbolShape } from './symbol-shapes.ts';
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

test('equations use a font of their own, and an underscore in Symbol is one', () => {
  expect(symbolText('MT Extra', '\uf055\uf068')).toBe('⋃ℏ');
  expect(symbolText('MT Extra', '\uf025:\u00d1\uf07d\u00a1')).toBe('˜∼∮⏞ℝ');
  expect(symbolText('Fences', 'afnszLQ')).toBe('(){}∫⎡⎦');
  expect(symbolText('Mathematica2Mono', '\uf048\uf04c8<')).toBe('(){}');
  expect(symbolText('Symbol', '\uf061\uf05f')).toBe('α_');
});

test('the box of a checkbox and what is in it are letters of Marlett', () => {
  expect(symbolText('Marlett', 'eb')).toBe('☐✓');
});

test('what is not known stays', () => {
  expect(symbolText('Wingdings', '漢')).toBe('漢');
  expect(isSymbolFont('Arial')).toBe(false);
  expect(isSymbolFont('WEBDINGS')).toBe(true);
});

test('plain bullets have the size and the place that they have in their font', () => {
  const box = (family: string, letter: string) => { const { x, y, width, height } = pathBounds(symbolShape(family, letter)!.path);
    return [x, y, width, height].map((value) => Math.round(value * 1000)); };
  expect(box('Wingdings 2', '\uf097')).toEqual([84, -554, 386, 386]);
  expect(box('Wingdings', 'n')).toEqual([84, -650, 579, 578]);
  expect(box('wingdings', '\u00a7')).toEqual(box('Wingdings', '\uf0a7'));
  expect(symbolShape('Wingdings', 'l')!.width).toBe(0.747);
  expect(symbolShape('Wingdings', 'J')).toBeUndefined();
  expect(symbolShape('Arial', 'l')).toBeUndefined();
});
