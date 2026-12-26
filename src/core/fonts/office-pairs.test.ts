import { expect, test } from 'vitest';
import { provideAll } from './all-extras.ts';
import { officeFont } from './office-fonts.ts';
import { type Kerned, pairsOf, writeKerning } from '../../../tools/fonts/letter-pairs.ts';
import { kerningOf, readKerning } from './office-pairs.ts';

provideAll();                              // Verdana is one of the rarer ones

// Letters of 1000 units, A and V closer by 80 and T and o by 200. It has no digits.
const PAIRS: Readonly<Record<string, number>> = { AV: 80, VA: 80, To: 200, Te: 198, 'Tï': -30 };
const font = {
  measures: { unitsPerEm: 2000 } as Kerned['measures'], glyph: (code: number) => (code >= 0x30 && code < 0x3a ? 0 : code),
  shape: (text: string, options?: { readonly features?: readonly string[] }) => Array.from(text, (char, i) => ({ glyph: 1, code: 1, x: 0, y: 0, cluster: i,
    advance: 1000 - (options?.features?.includes('-kern') ? 0 : PAIRS[char + (text[i + 1] ?? '')] ?? 0) })),
};

test('what stands closer is written and read again', () => {
  const data = writeKerning([pairsOf(font)]), closer = readKerning(data);
  expect(data).toMatch(/^[\w-]{180,260}$/);
  expect(closer('AVA')).toBeCloseTo(0.08, 2);
  expect(closer('To')).toBeCloseTo(0.1, 2);
  expect(closer('Tó Tel')).toBeCloseTo(0.2, 2);               // letters with accents as those without
  expect([closer('T'), closer(''), closer('on'), closer('T5'), closer('T漢o')]).toEqual([0, 0, 0, 0, 0]);
});

test('styles of a font: their own, those of the style they are made of, or none', () => {
  const wide = pairsOf(font), data = writeKerning([wide, wide.map(() => 0), wide.map((value) => value / 2), undefined]);
  const [regular, bold, italic, both] = [0, 1, 2, 3].map((style) => readKerning(data, style)('To'));
  expect([regular, bold, both]).toEqual([expect.closeTo(0.1, 2), 0, 0]);
  expect(italic).toBeCloseTo(0.05, 2);
});

test('a font without any is a dash', () => {
  expect(writeKerning([pairsOf({ ...font, shape: (text) => font.shape(text, { features: ['-kern'] }) })])).toBe('-');
  expect(readKerning('-')('To')).toBe(0);
});

test('fonts of Office: their own, those of one that is like them, those of the regular style, or none', () => {
  const [aptos, display, verdana, bold] = [{ family: 'Aptos' }, { family: 'Aptos Display' }, { family: 'Verdana' }, { family: 'Verdana', bold: true }].map((one) => kerningOf(one)?.('To')) as number[];
  expect(aptos).toBeGreaterThan(0.05);
  expect(display).toBe(aptos);
  expect(kerningOf({ family: 'Aptos', bold: true })?.('To')).toBe(aptos);
  expect(verdana).toBeGreaterThan(0.05);
  expect(bold).toBe(0);
  expect(kerningOf({ family: 'Nobody has it' })).toBeUndefined();
});

test('text is shorter by them, but not where letters are not to be kerned', () => {
  const { width } = officeFont({ family: 'Aptos' })!;
  expect(width('To')).toBeCloseTo(width('T')! + width('o')! - kerningOf({ family: 'Aptos' })!('To'));
  expect(width('To', ['-kern'])).toBeCloseTo(width('T')! + width('o')!);
});
