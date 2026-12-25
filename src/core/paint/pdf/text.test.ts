import { expect, test } from 'vitest';
import type { FontFace, Fonts, GlyphRun } from '../../fonts/fonts.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import type { Glyph } from '../../fonts/font-file.ts';
import { solid, type TextItem } from '../scene.ts';
import { Content } from './content.ts';
import { PdfFile } from './file.ts';
import { Structure } from './structure.ts';
import { PdfFonts } from './text.ts';

// A font whose glyphs all are half as wide as it is large, and that has whatever number they are given.
const face = {
  kind: 'truetype', glyphCount: 10, names: { postscript: 'Half' }, advance: () => 500, outline: () => [['Z']], table: () => undefined, subset: () => new Uint8Array(4),
  measures: { unitsPerEm: 1000, bounds: [0, 0, 1, 1], embeddable: true, weight: 400, ascent: 1, descent: 1, capHeight: 1, italicAngle: 0 },
} as unknown as FontFace;
const glyph = (glyph: number, cluster: number, more: Partial<Glyph> = {}): Glyph => ({ glyph, cluster, code: 97 + cluster, advance: 500, x: 0, y: 0, ...more });

// The operators for a text that is shaped so.
function drawn(text: string, glyphs: readonly Glyph[], item: Partial<TextItem> = {}, run: Partial<GlyphRun> = {}): string[] {
  const file = new PdfFile(), fonts: Fonts = { ...fixedFonts(), shape: () => [{ face, glyphs, ...run }] };
  const content = new Content({ file, fonts: new PdfFonts(file, fonts), images: new Map(), structure: new Structure(), made: new Map() });
  content.draw([{ type: 'text', x: 0, y: 0, text, width: 5 * glyphs.length, font: { family: 'Half', size: 10 }, fill: solid([0, 0, 0, 1]), ...item }], { matrix: [1, 0, 0, 1, 0, 0], opacity: 1 });
  return content.data.split('\n');
}
const shown = (...options: Parameters<typeof drawn>): string[] => drawn(...options).flatMap((line) => /Tm (.*) ET/.exec(line)?.[1] ?? []);

test('glyphs that follow each other are one string', () => {
  expect(shown('abc', [glyph(1, 0), glyph(2, 1), glyph(3, 2)])).toEqual(['<000100020003> Tj']);
});

test('kerning is a move between two glyphs', () => {
  expect(shown('abc', [glyph(1, 0, { advance: 420 }), glyph(2, 1), glyph(3, 2)])).toEqual(['[<0001>80<00020003>] TJ']);
});

test('a mark is moved over its letter and the pen goes back', () => {
  expect(shown('abc', [glyph(1, 0), glyph(2, 1, { advance: 0, x: -300, y: 100 }), glyph(3, 2)])).toEqual(['<0001> Tj 1 Ts [300<0002>] TJ 0 Ts [200<0003>] TJ']);
});

test('a glyph that stands for something else than before says so', () => {
  expect(shown('ab', [glyph(1, 0), glyph(1, 1)])).toEqual(['<0001> Tj /Span <</ActualText (b)>> BDC <0001> Tj EMC']);
});

test('glyphs in another order than their letters stand for them together', () => {
  expect(shown('abc', [glyph(1, 0), glyph(3, 2), glyph(2, 1)])).toEqual(['<0001> Tj /Span <</ActualText (bc)>> BDC <00030002> Tj EMC']);
  expect(shown('abc', [glyph(3, 2), glyph(2, 1), glyph(1, 0)], { rtl: true })).toEqual(['<000300020001> Tj']);
});

test('space goes after letters, not between them and their accents', () => {
  expect(shown('e\u0301a', [glyph(1, 0), glyph(2, 1, { advance: 0 }), glyph(3, 2)], { spacing: 1, width: 12 })).toEqual(['/Span <</ActualText <FEFF00650301>>> BDC <00010002> Tj EMC [400<0003>] TJ']);
});

test('a bold the font does not have is drawn with an outline, and an italic leans', () => {
  const operators = drawn('a', [glyph(1, 0)], {}, { bolder: true, slanted: true });
  expect(operators).toEqual(expect.arrayContaining(['0 0 0 rg', '0 0 0 RG', '2 Tr', 'BT 1 0 0.25 -1 0 0 Tm <0001> Tj ET']));
});
