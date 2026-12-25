import { expect, test } from 'vitest';
import type { FontFace, Fonts, GlyphRun } from '../../fonts/fonts.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { unzlib } from '../../package/inflate.ts';
import type { Glyph } from '../../fonts/font-file.ts';
import { solid, type TextItem } from '../scene.ts';
import { Content } from './content.ts';
import { PdfFile } from './file.ts';
import { Structure } from './structure.ts';
import { PdfFonts } from './text.ts';

// A font whose glyphs all are half as wide as it is large, and that has whatever number they are given.
const face = {
  kind: 'truetype', glyphCount: 10, names: { postscript: 'Half' }, advance: () => 500, outline: () => [['Z']], table: () => undefined, subset: () => new Uint8Array(4),
  measures: { unitsPerEm: 1000, bounds: [0, 0, 1, 1], embeddable: true, weight: 400, across: { ascent: 1, descent: 1, lineGap: 0 }, capHeight: 1, italicAngle: 0 },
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

// What a reader finds: the texts of the characters, one after the other.
function said(text: string, glyphs: readonly Glyph[], item: Partial<TextItem> = {}): string[] {
  const file = new PdfFile(), fonts: Fonts = { ...fixedFonts(), shape: () => [{ face, glyphs }] }, own = new PdfFonts(file, fonts);
  const content = new Content({ file, fonts: own, images: new Map(), structure: new Structure(), made: new Map() });
  content.draw([{ type: 'text', x: 0, y: 0, text, width: 5 * glyphs.length, font: { family: 'Half', size: 10 }, fill: solid([0, 0, 0, 1]), ...item }], { matrix: [1, 0, 0, 1, 0, 0], opacity: 1 });
  own.finish();
  const written = Buffer.from(file.finish({})).toString('latin1'), maps = [...written.matchAll(/stream\n([^]*?)\nendstream/g)].flatMap(([, data]) => {
    try { return [Buffer.from(unzlib(Buffer.from(data!, 'latin1'))).toString('latin1')]; } catch { return []; }
  });
  const texts = new Map(maps.flatMap((map) => [...map.matchAll(/^<(\w{4})> <(\w+)>$/gm)].map(([, code, text]) => [code!, Buffer.from(text!, 'hex').swap16().toString('utf16le')] as const)));
  const codes = [...content.data.matchAll(/<(\w+)>/g)].flatMap(([, codes]) => codes!.match(/.{4}/g)!);
  return codes.map((code) => texts.get(code)!);
}
const NOTHING = '\u200b';

test('a glyph that stands for something else than before has another code', () => {
  expect(shown('ab', [glyph(1, 0), glyph(1, 1)])).toEqual(['<0001000a> Tj']);
  expect(said('ab', [glyph(1, 0), glyph(1, 1)])).toEqual(['a', 'b']);
});

test('glyphs in another order than their letters still say them in theirs', () => {
  expect(said('abc', [glyph(1, 0), glyph(3, 2), glyph(2, 1)])).toEqual(['a', 'b', 'c']);
  expect(said('abc', [glyph(3, 2), glyph(2, 1), glyph(1, 0)], { rtl: true })).toEqual(['c', 'b', 'a']);
  expect(said('abc', [glyph(3, 1), glyph(2, 2), glyph(1, 0)], { rtl: true })).toEqual(['c', 'b', 'a']);
});

test('a ligature says all its letters, and a letter those of its accents', () => {
  expect(said('fib', [glyph(1, 0), glyph(2, 2)])).toEqual(['fi', 'b']);
  expect(said('be\u0301', [glyph(1, 0), glyph(2, 1), glyph(3, 1, { advance: 0 })])).toEqual(['b', 'e\u0301', NOTHING]);
  expect(said('بت', [glyph(3, 1, { advance: 0 }), glyph(1, 1), glyph(4, 0, { advance: 0 }), glyph(1, 0)], { rtl: true })).toEqual([NOTHING, 'ت', NOTHING, 'ب']);
});

test('a glyph that takes room but has no letter left is not taken for a space', () => {
  expect(shown('a', [glyph(1, 0), glyph(2, 0)])).toEqual(['/Span <</ActualText (a)>> BDC <00010002> Tj EMC']);
});

test('a hyphen at the end of a line can say that it is none of the word', () => {
  expect(said('-', [glyph(1, 0)], { means: '\u00ad' })).toEqual(['\u00ad']);
});

test('space goes after letters, not between them and their accents', () => {
  expect(shown('e\u0301a', [glyph(1, 0), glyph(2, 1, { advance: 0 }), glyph(3, 2)], { spacing: 1, width: 12 })).toEqual(['[<00010002>400<0003>] TJ']);
});

test('the letters of a font that may not be embedded are drawn as paths, over text to find', () => {
  const guarded = { ...face, measures: { ...face.measures, embeddable: false }, outline: () => [['M', 0, 0], ['L', 100, 0], ['Z']] } as unknown as FontFace;
  const operators = drawn('ab', [glyph(1, 0), glyph(2, 1)], {}, { face: guarded });
  expect(operators).toContain('0 0 m 1 0 l h f');
  expect(operators).toContain('5 0 m 6 0 l h f');
  expect(operators).toContain('3 Tr');
});

test('a bold the font does not have is drawn with an outline, and an italic leans', () => {
  const operators = drawn('a', [glyph(1, 0)], {}, { bolder: true, slanted: true });
  expect(operators).toEqual(expect.arrayContaining(['0 0 0 rg', '0 0 0 RG', '2 Tr', 'BT 1 0 0.25 -1 0 0 Tm <0001> Tj ET']));
});
