import { expect, test } from 'vitest';
import { provideAll } from './all-extras.ts';
import { baseLetter } from './office-characters.ts';
import { officeFont } from './office-fonts.ts';
import { type Kerned, pairsOf, writeKerning } from '../../../tools/fonts/letter-pairs.ts';
import { kerningOf, readKerning } from './office-pairs.ts';
import { readSlideKerning, slideKerning } from './slide-kerning.ts';
import { writeSlideKerning } from '../../../tools/fonts/slide-kerning.ts';

provideAll();                              // Verdana is one of the rarer ones

// Letters of 1000 units, A and V closer by 80 and T and o by 200. It has no digits.
const PAIRS: Readonly<Record<string, number>> = { AV: 80, VA: 80, To: 200, Te: 198, 'Tï': -30 };
const font = {
  measures: { unitsPerEm: 2000 } as Kerned['measures'], glyph: (code: number) => (code >= 0x30 && code < 0x3a ? 0 : code),
  characters: () => [],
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
  expect(closer('T𠮷oA🌳VTo')).toBe(closer('To'));
});

test('combining marks and jamo compose before looking up the widths of kana and Hangul', () => {
  expect(baseLetter('カ\u3099\u1100\u1161\u11a8e\u0301\u00a0')).toBe('ガ각e ');
  expect(baseLetter('\u302b\u302a')).toBe('\u302a\u302b');
  for (const family of ['MS UI Gothic', 'MS PMincho', 'Yu Mincho']) {
    const { width } = officeFont({ family })!;
    expect(width('𠮷')).toBe(1);
    expect(width('𠮷か\u3099')).toBe(1 + width('が')!);
    expect(width('か\u3099', [], 144)).toBe(width('が', [], 144));
  }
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

test('slide kerning keeps signed adjustments across gaps and rounds each pair on its own', () => {
  const data = writeSlideKerning({ ...font, kerning: () => (a, b) => String.fromCharCode(a, b) === 'AV' ? -80 : String.fromCharCode(a, b) === 'zo' ? 49 : 0 });
  const adjust = readSlideKerning(data);
  expect(adjust('AVzoAV', 2048)).toBe(-82 + 50 - 82);
  expect(adjust('AV', 144)).toBe(-144 / 25);
  expect(adjust('AV', 512)).toBe(-513 / 25);  // -512.5 divisions
  expect(adjust('zo', 512)).toBe(313 / 25);
  expect(adjust('AVzoAV', 144)).toBe(-6 + 4 - 6);
  expect(adjust('A日Vz🌳o', 144)).toBe(0);
  expect(readSlideKerning(writeSlideKerning({ ...font, kerning: () => undefined }))('AV', 2048)).toBe(0);
});

test('PowerPoint uses each style’s Windows kern table, including a synthesized bold face', () => {
  expect(slideKerning('segoe ui', 0)('AV', 2048)).toBe(-117);
  expect(slideKerning('segoe ui', 3)('AV', 2048)).toBe(-135);
  expect(slideKerning('calibri light', 3)('AV', 2048)).toBe(-135);
  expect(slideKerning('tahoma', 3)('To', 2048)).toBe(0);
  // At 18 pt the pair narrows the word by 0.705 pt. Only the nominal advances are rounded to eighths.
  expect(slideKerning('calibri light', 0)('AV', 144) / 8).toBe(-0.705);
  const { width } = officeFont({ family: 'Aptos', italic: true })!;
  expect(width('AV', [], 2048)).toBe(width('AV', ['-kern'], 2048)! - 133 / 2048);
  expect(width('aa', [], 144)).toBe(width('aa', ['-kern'], 144));
});

test('PowerPoint applies a shared glyph’s spacing only to the Unicode alias in the Windows pair list', () => {
  const pairs = readSlideKerning(writeSlideKerning({
    ...font, characters: () => [[45, 45], [0x2010, 45]],
    glyph: (code) => code === 0x2010 ? 45 : code, kerning: () => (a, b) => a === 84 && b === 45 ? -125 : 0,
  }));
  expect(pairs('T-', 2048)).toBe(0);
  expect(pairs('T\u2010', 2048)).toBe(-128);
  const adjustment = (family: string, text: string) => {
    const { width } = officeFont({ family })!;
    return (width(text, [], 2048)! - width(text, ['-kern'], 2048)!) * 2048;
  };
  expect(['T-', 'T\u2010', 'T\u2011'].map((text) => adjustment('Calibri Light', text))).toEqual([0, -170, 0]);
  expect(['T;', 'T\u037e'].map((text) => adjustment('Tahoma', text))).toEqual([0, -190]);
  expect(adjustment('Segoe UI', 'f)')).toBe(0);
  expect(adjustment('Cambria', 'T\u2010')).toBe(0);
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
