// Reads a small font made here, with one of everything. test/fonts.corpus.ts compares real ones with HarfBuzz.
import { describe, expect, test, vi } from 'vitest';
import { zlib } from '../package/deflate.ts';
import { readCff } from './cff.ts';
import { hasAll } from './file-fonts.ts';
import { fileFonts, FontError, type FontFile, readFonts } from './files/index.ts';
import { tag, tinyFont, tinyTables, u16, u32 } from '../../../test/tiny-font.ts';
import { writeSfnt } from './sfnt.ts';

const tables = tinyTables, file = tinyFont();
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
  test('a letter that the font has only in parts', () => {
    const has = (code: number) => ('s\u030c\u1112\u1161\u11ab'.includes(String.fromCodePoint(code)) ? code : 0), parts = Object.assign(font(), { glyph: has, advance: (glyph: number) => glyph });
    expect([hasAll({ glyph: has }, 'š'), hasAll({ glyph: has }, 'ř'), hasAll({ glyph: has }, '한')]).toEqual([true, false, false]);
    expect(seen(parts.shape('š'))).toEqual([[0x73, 0x73], [0x30c, 0]]);
  });
  test('a whole letter in another file of the font goes before its parts in this one', () => {
    const only = (codes: string) => Object.assign(font(), { glyph: (code: number) => (codes.includes(String.fromCodePoint(code)) ? 1 : 0) });
    const first = only('as\u030c'), second = only('š'), source = { families: ['Tiny'], weight: 400, italic: false, load: () => first };
    const faces = (part?: () => FontFile) => fileFonts([{ ...source, ...(part && { part }) }]).shape('aš', { family: 'Tiny', size: 10 }).map(({ face }) => face);
    expect(faces(() => second)).toEqual([first, second]);
    expect(faces()).toEqual([first]);
  });
  test('a text as a browser has to be given it', () => {
    const has = (code: number) => ('afi\u0323\u0306Á'.includes(String.fromCodePoint(code)) ? 1 : 0), parts = Object.assign(font(), { glyph: has });
    const tiny = { family: 'Tiny', size: 10 }, apart = { features: ['-liga', '-clig'] };
    expect(fileFonts([font()]).written('Afi fA', tiny, apart)).toBe('Af\u200ci fA');
    expect(fileFonts([font()]).written('Afi fA', tiny)).toBe('Afi fA');
    expect(fileFonts([parts]).written('Áặ', tiny)).toBe('Áa\u0323\u0306');
    expect(fileFonts([parts]).written('ế', tiny)).toBe('ế');              // nor does it have the parts
  });

  test('plain text goes to the font as a whole only if that has all of ASCII', () => {
    const tiny = { family: 'Tiny', size: 10 }, lacking = (codes: string) => Object.assign(font(), { glyph: (code: number) => (codes.includes(String.fromCodePoint(code)) ? 0 : 1), needed: vi.fn() });
    const runs = (first: FontFile, text: string) => {
      const other = Object.assign(readFonts(tinyFont({ family: 'Other' }))[0]!, { glyph: () => 1 });
      return fileFonts([first, other], { fallbacks: ['Other'] }).shape(text, tiny).map(({ face }) => (face === first ? 'own' : 'other'));
    };
    expect(runs(lacking(''), 'A~V')).toEqual(['own']);
    expect(runs(lacking('~'), 'A~V')).toEqual(['own', 'other', 'own']);
    expect(runs(lacking('д'), 'AдV')).toEqual(['own', 'other', 'own']);
    // The one that is asked for its letters is told of them, though the width is Office's.
    const stand = Object.assign(readFonts(tinyFont({ family: 'Liberation Sans' }))[0]!, { glyph: () => 1, needed: vi.fn() });
    expect(fileFonts([stand]).width('Plain text', { family: 'Verdana', size: 10 })).toBeGreaterThan(0);
    expect(stand.needed.mock.calls).toEqual([['Plain text']]);
  });

  test('what a font joins is found once, however often others come beside it', () => {
    const one = font(), shape = vi.spyOn(one, 'shape'), tiny = { family: 'Tiny', size: 10 }, features = ['-liga'];
    expect(fileFonts([one]).written('Afi', tiny, { features })).toBe('Af\u200ci');
    const asked = shape.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    expect(fileFonts([one, readFonts(tinyFont({ family: 'Other' }))[0]!]).written('Afi', tiny, { features })).toBe('Af\u200ci');
    expect(shape.mock.calls.length).toBe(asked);
  });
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

  test('a part of it can have glyphs put together of others', () => {
    const own = font(), accented = { advance: 650, parts: [{ glyph: 3, x: 10, y: 0 }, { glyph: 2, x: 100, y: 700 }] };
    const part = readFonts(own.subset([3], new Map([[12, accented], [9, { advance: 5, parts: [{ glyph: 1, x: 0, y: 0 }] }]])))[0]!;
    expect(part.glyphCount).toBe(13);
    expect(part.outline(12)).toEqual([['M', 10, 0], ['Q', 60, 100, 110, 0], ['Z'], ['M', 110, 700], ['L', 710, 700], ['L', 710, 1300], ['L', 110, 1300], ['Z']]);
    expect([12, 9, 3].map(part.advance)).toEqual([650, 5, own.advance(3)]);
    expect([part.outline(9), part.outline(3)]).toEqual([[], own.outline(3)]);
  });
  test('a new glyph may have the number of one that another is made of', () => { // fonts with all numbers taken
    const own = font(), part = readFonts(own.subset([7], new Map([[2, { advance: 50, parts: [{ glyph: 3, x: 0, y: 0 }] }]])))[0]!;
    expect(part.outline(7)).toEqual(own.outline(7));
    expect(part.outline(2)).toEqual(own.outline(3));
  });

  test('making a subset leaves the font as it is, also one in a Buffer', () => {
    const [shared] = readFonts(Buffer.from(file)), before = shared!.subset([3, 7]);
    shared!.subset([1]);
    expect(shared!.subset([3, 7])).toEqual(before);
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

// A few bytes can ask for more than any computer has, so what a font makes of a text or a glyph has a limit.
describe('fonts that ask for too much', () => {
  const withGlyph = (bytes: readonly number[]): FontFile => {                   // as glyph 7
    const changed = tables().set('glyf', Uint8Array.from(bytes));
    return readFonts(writeSfnt(changed.set('loca', Uint8Array.from(u32(0, 0, 0, 0, 0, 0, 0, 0, bytes.length, bytes.length)))))[0]!;
  };
  // Three lookups for A, all the same one.
  const withLookup = (type: number, subtable: readonly number[]): FontFile => readFonts(writeSfnt(tables().set('GSUB',
    Uint8Array.from([...u32(0x00010000), ...u16(10, 30, 48), ...u16(1), ...tag('latn'), ...u16(8), ...u16(4, 0),
      ...u16(0, 0xffff, 1, 0), ...u16(1), ...tag('liga'), ...u16(8), ...u16(0, 3, 0, 1, 2),
      ...u16(3, 8, 8, 8), ...u16(type, 0, 1, 8), ...subtable]))))[0]!;
  const times = (count: number, values: readonly number[]): number[] => Array.from({ length: count }, () => values).flat();

  test('a glyph made of itself', () => {
    const itself = [...u16(-1, 0, 0, 1, 1), ...times(40, u16(0x0023, 7, 0, 0)), ...u16(0x0003, 7, 0, 0)];
    expect(withGlyph(itself).outline(7)).toEqual([]);
  });
  test('contours that end before they begin', () => {
    const ends = times(1000, u16(0, 60_000));
    expect(withGlyph([...u16(2000, 0, 0, 1, 1), ...ends, ...u16(0), ...times(236, [57, 255])]).outline(7)).toEqual([]);
  });
  test('glyphs that become many, again and again', () => {
    const many = withLookup(2, [...u16(1, 8, 1, 14), ...u16(1, 1, 2), ...u16(900), ...times(900, u16(2))]);
    expect(many.shape('A').length).toBeLessThan(2000);
  });
  test('rules that apply themselves', () => {
    const itself = withLookup(5, [...u16(3, 1, 200, 8 + 800), ...times(200, u16(0, 0)), ...u16(1, 1, 2)]);
    expect(seen(itself.shape('A'))).toEqual([[2, 700]]);
  });
  test('PostScript programs that call themselves', () => {
    const list = (item: readonly number[]): number[] => [...u16(1), 2, ...u16(1, 1 + item.length), ...item];
    const start = [1, 0, 4, 1, ...list([65])], calls = list(times(200, [32, 29]));
    const at = start.length + list([0, 0, 0, 0]).length + 2 + calls.length;
    const cff = readCff(Uint8Array.from([...start, ...list([28, ...u16(at), 17]), ...u16(0), ...calls, ...list([32, 29, 14])]));
    expect(cff.outline(0)).toEqual([]);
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
  test('PowerPoint rounds advances and the adjustment between letters separately', () => {
    const fonts = fileFonts([font()]), face = { family: 'Tiny', size: 12 }, advanceSteps = 12 * 8;
    expect(fonts.width('AV', face)).toBeCloseTo(15.84);
    expect(fonts.width('AV', face, { advanceSteps })).toBeCloseTo(67 * 2 / 8 - 0.96, 8);
    expect(fonts.width('AV', face, { advanceSteps, features: ['-kern'] })).toBe((67 * 2) / 8);
    expect(fonts.width('AV', face)).toBeCloseTo(15.84);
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
