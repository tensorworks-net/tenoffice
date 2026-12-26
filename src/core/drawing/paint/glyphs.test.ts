import { expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import type { TextItem } from '../../paint/scene.ts';
import { lettersOf } from './glyphs.ts';

const fonts = fixedFonts();                // half as wide as they are high
const text = (says: string, more: Partial<TextItem> = {}): TextItem => ({ type: 'text', text: says, x: 100, y: 0, width: 5 * says.length, font: { family: 'A', size: 10 }, ...more });
const placed = (item: TextItem) => lettersOf(item, fonts).map(({ text: letter, x, width }) => [letter, x, width]);

test('letters stand where they stood in their run, with the space between them', () => {
  expect(placed(text('ab c'))).toEqual([['a', 100, 5], ['b', 105, 5], ['c', 115, 5]]);
  expect(placed(text('abc', { spacing: 2, width: 21 }))).toEqual([['a', 100, 5], ['b', 107, 5], ['c', 114, 5]]);
  expect(placed(text('ab', { width: 20 }))).toEqual([['a', 100, 10], ['b', 110, 10]]);
});

test('Hebrew goes the other way, and an accent stays on its letter', () => {
  expect(placed(text('אב', { rtl: true }))).toEqual([['א', 105, 5], ['ב', 100, 5]]);
  expect(lettersOf(text('e\u0301a'), fonts).map((item) => item.text)).toEqual(['e\u0301', 'a']);
});

test('what is written in one is not taken apart', () => {
  const word = text('سلام', { rtl: true });
  expect(lettersOf(word, fonts)).toEqual([word]);
});
