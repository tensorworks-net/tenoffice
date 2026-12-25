// Reads a small font made here, with one of everything. test/fonts.corpus.ts compares real ones with HarfBuzz.
import { describe, expect, test } from 'vitest';
import { zlib } from '../package/deflate.ts';
import { fileFonts } from './file-fonts.ts';
import { FontError, readFonts, type FontFile } from './font-file.ts';
import { writeSfnt } from './subset.ts';

const u16 = (...values: number[]): number[] => values.flatMap((value) => [(value >> 8) & 255, value & 255]);
const u32 = (...values: number[]): number[] => values.flatMap((value) => u16(value >>> 16, value & 0xffff));
const tag = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

// Glyphs: 0 missing, 1 space, 2 A (a square), 3 V (a curve), 4 f, 5 i, 6 fi, 7 Á (made of A and 8), 8 an accent
const ADVANCES = [500, 250, 700, 700, 300, 200, 480, 700, 0];
const square = (x: number, y: number, size: number): number[] => [
  ...u16(1, x, y, x + size, y + size), ...u16(3), ...u16(0), 1, 1, 1, 1, ...u16(x, size, 0, -size), ...u16(y, 0, size, 0),
];
const curve = [...u16(1, 0, 0, 100, 100), ...u16(2), ...u16(0), 1, 0, 1, ...u16(0, 50, 50), ...u16(0, 100, -100)];
const composite = [...u16(-1, 10, 0, 610, 650), ...u16(0x0023, 2, 0, 0), ...u16(0x0003, 8, 100, 600)];

function tables(): Map<string, Uint8Array> {
  const glyphs = [square(0, 0, 400), [], square(10, 0, 600), curve, square(0, 0, 100), square(0, 0, 90), square(0, 0, 80),
    composite, square(0, 0, 50)].map((glyph) =>
    (glyph.length % 4 ? [...glyph, ...new Array<number>(4 - (glyph.length % 4)).fill(0)] : glyph));
  const offsets = [0];
  for (const glyph of glyphs) offsets.push(offsets.at(-1)! + glyph.length);
  const codes = [[0x20, 1], [0x41, 2], [0x56, 3], [0x66, 4], [0x69, 5], [0xc1, 7]] as const, count = codes.length + 1;
  const cmap4 = [...u16(4, 16 + 8 * count, 0, 2 * count, 0, 0, 0), ...codes.flatMap(([code]) => u16(code)), ...u16(0xffff),
    ...u16(0), ...codes.flatMap(([code]) => u16(code)), ...u16(0xffff), ...codes.flatMap(([code, glyph]) => u16(glyph - code)),
    ...u16(1), ...u16(...new Array<number>(count).fill(0))];
  const name = 'Tiny', names = [1, 4, 6].flatMap((id, i) => u16(3, 1, 0x409, id, 2 * name.length, i * 0));
  const liga = [...u32(0x00010000), ...u16(10, 30, 44), ...u16(1), ...tag('latn'), ...u16(8), ...u16(4, 0), ...u16(0, 0xffff, 1, 0),
    ...u16(1), ...tag('liga'), ...u16(8), ...u16(0, 1, 0),
    ...u16(1, 4), ...u16(4, 0, 1, 8), ...u16(1, 8, 1, 14), ...u16(1, 1, 4), ...u16(1, 4), ...u16(6, 2, 5)];
  const data: Record<string, number[]> = {
    head: [...u32(0x00010000, 0, 0, 0x5f0f3cf5), ...u16(0, 1000), ...new Array<number>(16).fill(0),
      ...u16(0, 0, 700, 700, 0, 8, 2, 1, 0)],
    hhea: [...u32(0x00010000), ...u16(750, -250, 220), ...new Array<number>(24).fill(0), ...u16(ADVANCES.length)],
    maxp: [...u32(0x00010000), ...u16(ADVANCES.length), ...new Array<number>(26).fill(0)],
    hmtx: ADVANCES.flatMap((advance, i) => u16(advance, i === 2 || i === 7 ? 10 : 0)),
    cmap: [...u16(0, 1, 3, 1), ...u32(12), ...cmap4],
    name: [...u16(0, 3, 6 + 36), ...names, ...[...name].flatMap((char) => u16(char.charCodeAt(0)))],
    kern: [...u16(0, 1), ...u16(0, 20, 1), ...u16(1, 6, 0, 0), ...u16(2, 3, -80)],
    GSUB: liga, glyf: glyphs.flat(), loca: u32(...offsets),
  };
  return new Map(Object.entries(data).map(([key, bytes]) => [key, Uint8Array.from(bytes)]));
}
const file = writeSfnt(tables());
const font = (): FontFile => readFonts(file)[0]!;
const seen = (glyphs: ReturnType<FontFile['shape']>) => glyphs.map(({ glyph, advance }) => [glyph, advance]);

describe('a font file', () => {
  test('names, measures and characters', () => {
    expect(font()).toMatchObject({ kind: 'truetype', glyphCount: 9, names: { family: 'Tiny', postscript: 'Tiny' },
      measures: { unitsPerEm: 1000, ascent: 750, descent: 250, lineGap: 220 } });
    // no-break space as the other
    expect([0x20, 0x41, 0xc1, 0x42, 0xa0].map((code) => font().glyph(code))).toEqual([1, 2, 7, 0, 1]);
    expect([...font().characters()]).toHaveLength(6);
  });
  test('kerning and ligatures, unless switched off', () => {
    expect(seen(font().shape('AV'))).toEqual([[2, 620], [3, 700]]);
    expect(seen(font().shape('AV', { features: ['-kern'] }))).toEqual([[2, 700], [3, 700]]);
    expect(seen(font().shape('fi'))).toEqual([[6, 480]]);
    expect(seen(font().shape('fi', { features: ['-liga'] }))).toEqual([[4, 300], [5, 200]]);
    expect(font().shape('Afi').map(({ cluster }) => cluster)).toEqual([0, 1]);
  });
  test('a letter with its accent in two characters', () => expect(seen(font().shape('A\u0301'))).toEqual([[7, 700]]));
  test('outlines, also of glyphs made of others', () => {
    expect(font().outline(2)).toEqual([['M', 10, 0], ['L', 610, 0], ['L', 610, 600], ['L', 10, 600], ['Z']]);
    expect(font().outline(3)).toEqual([['M', 0, 0], ['Q', 50, 100, 100, 0], ['Z']]);
    expect(font().outline(7).filter(([type]) => type === 'M')).toEqual([['M', 10, 0], ['M', 100, 600]]);
    expect(font().outline(1)).toEqual([]);
  });
  test('a part of it is a font too, with the same numbers', () => {
    const part = readFonts(font().subset([7]))[0]!;
    expect(part.outline(7)).toEqual(font().outline(7));
    expect(part.outline(3)).toEqual([]);
    expect(part.advance(7)).toBe(700);
    expect(font().subset([7]).length).toBeLessThan(file.length);
  });
  test('in a WOFF', () => {
    const all = [...tables()], packed = all.map(([, data]) => zlib(data));
    let at = 44 + 20 * all.length;
    const directory = all.flatMap(([key, data], i) => {
      const length = Math.min(packed[i]!.length, data.length), entry = [...tag(key), ...u32(at, length, data.length, 0)];
      at += length;
      return entry;
    });
    const woff = Uint8Array.from([...tag('wOFF'), ...u32(0x00010000, 0), ...u16(all.length, 0), ...new Array<number>(28).fill(0),
      ...directory, ...all.flatMap(([, data], i) => [...(packed[i]!.length < data.length ? packed[i]! : data)])]);
    expect(seen(readFonts(woff)[0]!.shape('AVfi'))).toEqual(seen(font().shape('AVfi')));
  });
  test('damaged ones say so, or show less', () => {
    expect(() => readFonts(new Uint8Array(20))).toThrow(FontError);
    expect(() => readFonts(Uint8Array.from([...tag('wOF2'), ...new Array<number>(20).fill(0)]))).toThrow(/WOFF2/);
    for (let length = 12; length < file.length; length += 7) {
      try {
        for (const cut of readFonts(file.slice(0, length))) {
          cut.shape('AVfi A\u0301');
          cut.outline(7);
          cut.subset([3, 7]);
        }
      } catch (error) {
        expect([length, error]).toEqual([length, expect.any(FontError)]);
      }
    }
  });
});

describe('fonts from files', () => {
  test('measure and shape', () => {
    const fonts = fileFonts([font()]);
    expect(fonts.width('AV', { family: 'Tiny', size: 10 })).toBeCloseTo(13.2);
    expect(fonts.width('AV', { family: 'tiny', size: 20 })).toBeCloseTo(26.4);
    expect(fonts.metrics({ family: 'Tiny', size: 10 })).toMatchObject({ ascent: 7.5, descent: 2.5, lineGap: 2.2 });
    expect(fonts.shape('A', { family: 'Tiny', size: 10, bold: true })).toMatchObject([{ bolder: true, glyphs: [{ glyph: 2 }] }]);
  });
  test('a missing font of Office is as wide and high as it would be', () => {
    const fonts = fileFonts([font()]), plain = fileFonts([font()], { likeOffice: false }), aptos = { family: 'Aptos', size: 100 };
    expect(fonts.resolve('Aptos')).toBe('Tiny');
    expect(fonts.width('A A', aptos)).not.toBeCloseTo(plain.width('A A', aptos));
    expect(plain.width('A A', aptos)).toBeCloseTo(165);
    const { ascent, descent } = fonts.metrics(aptos);
    expect(ascent + descent).toBeCloseTo(122.07, 1);
  });
});
