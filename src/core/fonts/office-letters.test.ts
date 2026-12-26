import { expect, test } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import { fileFonts, readFonts } from './files/index.ts';
import { lettersOf } from './office-letters.ts';

const width = (family: string, text: string, rest: { bold?: boolean; italic?: boolean } = {}, isSerif = false): number | undefined => {
  const value = lettersOf({ family, ...rest }, isSerif)?.width(text);
  return value && Math.round(value * 1e4) / 1e4;
};

// What the fonts themselves say, shaped, in parts of their size.
test('letters are as wide as in the fonts of Office', () => {
  expect(['שלום', 'السَّلام', 'الإسلام', 'می\u200cشود', '٣٤'].map((text) => width('Arial', text))).toEqual([2.0024, 1.8833, 2.2202, 2.2827, 1.0518]);
  expect(width('Tahoma', 'ภาษาไทย')).toBe(4.1411);
  expect(width('Times New Roman', 'السلام', { bold: true })).toBe(1.9609);
});
test('marks take no room, and letters are joined over them', () => expect(width('Arial', 'שָׁלוֹם')).toBe(width('Arial', 'שלום')));
test('slanted ones that a font does not have are as wide as its upright ones', () => {
  expect(width('Arial', 'السلام', { italic: true })).toBe(width('Arial', 'السلام'));
  expect(width('Arial', 'السلام', { bold: true, italic: true })).toBe(width('Arial', 'السلام', { bold: true }));
});
test('a font without a script takes them from Arial or Times New Roman', () => {
  expect(width('Garamond', 'שלום', {}, true)).toBe(width('Times New Roman', 'שלום'));
  expect(width('Verdana', 'שלום')).toBe(width('Arial', 'שלום'));
  expect(width('Garamond', 'ภาษา')).toBeUndefined();
});

test('text in a font that stands in is as wide and as high as it would be', () => {
  const fonts = fileFonts([readFonts(tinyFont({ family: 'Liberation Sans' }))[0]!]), arial = { family: 'Arial', size: 10 };
  expect(fonts.width('שלום', arial)).toBeCloseTo(20.024);
  expect(fonts.width('A שלום V', arial)).toBeCloseTo(fonts.width('A ', arial) + 20.024 + fonts.width(' V', arial));
  expect(fonts.metrics(arial, 'שלום')).toEqual(fonts.metrics(arial));
  expect(fonts.width('שלום', { family: 'Unheard Of', size: 10 })).toBeCloseTo(20); // not known: its own sign for what is missing
});
