import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import { cssFamilies } from './css.ts';
import { writeWidths } from './office-fonts.ts';
import { type FontPack, readSets, readSlices, unicodeRange, writeSet, writeSlices } from './pack.ts';
import { webFonts } from './web.ts';

// Two families with the letters of the small font: ' AVfi', and 'Á' in a larger file; 'V' and 'f' are also in one that is cut
// into slices, as if they were Japanese.
const MEASURES = '1000 750 250 220 750 250 220 100 50 250 500 700 0';
const widths = writeWidths({ glyph: (code) => code, advance: (code) => ({ 0x20: 250, 0x41: 700, 0x56: 700, 0x66: 300, 0x69: 200 })[code] ?? 400 });
const PACK: FontPack = {
  version: 'v1', sets: ['20 41 56 66 69', '0+c1', '41', '56 66'], covers: [{ latin: 0, 'latin-2': 1 }, { latin: 2, jpan: 3 }], slices: { jpan: 2 },
  families: { Carlito: { r: [0, MEASURES, widths], b: [0, MEASURES, 420] }, 'Noto Sans CJK JP': { r: [1, MEASURES, 500] } },
  hyphens: { nb: 'hyph-no.tex', nn: 'hyph-no.tex', de: 'hyph-de.tex' },
};
const LIST = writeSlices([['V'.charCodeAt(0)], ['f'.charCodeAt(0)]]);

let asked: string[], missing: Set<string>, faces: { family: string; descriptors: FontFaceDescriptors }[];
const read = async (path: string) => {
  asked.push(path);
  if (missing.has(path)) throw new Error('404');
  if (path.endsWith('.tex')) return new TextEncoder().encode('\\patterns{\n1a\n}');
  return path.endsWith('.json') ? new TextEncoder().encode(JSON.stringify(path === 'index.json' ? PACK : LIST)) : tinyFont({ family: 'Web Font 1' });
};
const set = { add: (face: unknown) => faces.push(face as (typeof faces)[number]) };
beforeEach(() => {
  [asked, missing, faces] = [[], new Set(), []];
  vi.stubGlobal('FontFace', class {
    readonly family: string;
    readonly descriptors: FontFaceDescriptors;
    constructor(family: string, _data: unknown, descriptors: FontFaceDescriptors) { this.family = family; this.descriptors = descriptors; }
    async load() { return this; }
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const calibri = { family: 'Calibri', size: 10 }, plain = { features: ['-kern', '-liga'] };

test('text is as wide before its font is there as after, and only that font is loaded', async () => {
  const web = await webFonts(read, { faces: set }), before = web.fonts, width = before.width('AVA fi', calibri, plain), lines = before.metrics(calibri);
  expect(width).toBeCloseTo(28.5);
  expect(await web.load()).toBe(true);
  expect(asked).toEqual(['index.json', 'v1/carlito/r-latin.woff']);
  expect(faces).toMatchObject([{ family: 'Carlito', descriptors: { weight: '400', style: 'normal', unicodeRange: 'U+20,U+41,U+56,U+66,U+69,U+c1' } }]);
  expect(web.fonts).not.toBe(before);
  expect([web.fonts.width('AVA fi', calibri, plain), web.fonts.metrics(calibri)]).toEqual([width, lines]);
  expect(web.fonts.shape('A', calibri)[0]).toMatchObject({ face: { names: { family: 'Web Font 1' } }, glyphs: [{ glyph: 2 }] });
  expect(web.fonts.width('AV', calibri)).toBeCloseTo(13.2);            // now with kerning
  expect(await web.load()).toBe(false);
});

test('letters are as close before the font is there', async () => {
  const web = await webFonts(read, { faces: set }), apart = { features: ['-kern'] };
  expect(web.fonts.width('AV', calibri, apart) - web.fonts.width('AV', calibri)).toBeCloseTo(0.39, 1); // as in Calibri
  expect(web.fonts.shape('AV', calibri)[0]!.glyphs.map(({ advance }) => advance)).toEqual([expect.closeTo(661, -1), 700]);
});

test('of files that include each other the larger is loaded alone, and serves for both', async () => {
  const web = await webFonts(read, { faces: set });
  web.fonts.width('AÁ', calibri);
  await web.load();
  expect(asked.slice(1)).toEqual(['v1/carlito/r-latin-2.woff']);
  expect(web.fonts.shape('AÁV', calibri).map(({ glyphs }) => glyphs.map(({ glyph }) => glyph))).toEqual([[2, 7, 3]]);
  expect(await web.load()).toBe(false);
});

test('what a file turns out not to have is looked for in others', async () => {
  const claims = { ...PACK, sets: ['20 41 56 5a 66 69', ...PACK.sets.slice(1)] };           // there is no Z
  const web = await webFonts(async (path) => path === 'index.json' ? new TextEncoder().encode(JSON.stringify(claims)) : read(path), { faces: false });
  expect(web.fonts.width('ÁZ', calibri)).toBeGreaterThan(0);
  await web.load();
  expect(web.fonts.shape('ÁZ', calibri).map(({ face, glyphs }) => [face.names.family, ...glyphs.map(({ glyph }) => glyph)])).toEqual([['Web Font 1', 7, 0]]);
  expect(await web.load()).toBe(false);
});

test('another file of a font is no other font: lines are as high as before', async () => {
  const high = MEASURES.replace('750 250', '1500 900'), more = { ...PACK, sets: ['20 41', '0+416', ...PACK.sets.slice(2)], families: { Carlito: { r: [0, high, widths] } } };
  const { fonts } = await webFonts(async () => new TextEncoder().encode(JSON.stringify(more)), { faces: false });
  expect(fonts.metrics(calibri, 'AЖ')).toEqual(fonts.metrics(calibri));
});

test('bold is a file of its own', async () => {
  const web = await webFonts(read, { faces: set });
  web.fonts.width('A', { ...calibri, bold: true });
  await web.load();
  expect([asked.at(-1), faces[0]!.descriptors.weight]).toEqual(['v1/carlito/b-latin.woff', '700']);
});

test('a slice is found by the list, which comes first', async () => {
  const web = await webFonts(read, { faces: set }), gothic = { family: 'Yu Gothic', size: 10 };
  web.fonts.width('f', gothic);
  while (await web.load()) web.fonts.width('f', gothic);
  expect(asked.slice(1)).toEqual(['v1/jpan.json', 'v1/noto-sans-cjk-jp/r-jpan-1.woff']);
  web.fonts.width('Vf', gothic);
  await web.load();
  expect(asked.slice(3)).toEqual(['v1/noto-sans-cjk-jp/r-jpan-0.woff']);
  expect(web.fonts.shape('Vf', gothic).map(({ glyphs }) => glyphs.map(({ glyph }) => glyph))).toEqual([[3], [4]]);
});

test('a font of Office with widths of its own is loaded too, though nobody has to measure in what stands in for it', async () => {
  const web = await webFonts(read, { faces: set }), aptos = { family: 'Aptos', size: 10 }, width = web.fonts.width('A', aptos);
  await web.load();
  expect(asked.at(-1)).toBe('v1/carlito/r-latin.woff');
  expect(web.fonts.width('A', aptos)).toBe(width);
});

test('what does not come is asked for again only after a while', async () => {
  vi.useFakeTimers();
  const web = await webFonts(read, { faces: set }), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  missing.add('v1/carlito/r-latin.woff');
  web.fonts.width('A', calibri);
  expect([await web.load(), await web.load(), asked.length, warn.mock.calls.length]).toEqual([false, false, 2, 1]);
  missing.clear();
  vi.advanceTimersByTime(60_000);
  expect([await web.load(), asked.length]).toEqual([true, 3]);
  warn.mockRestore();
});

test('it says whether something that was asked for is missing', async () => {
  const web = await webFonts(read, { faces: set });
  expect(web.isWaiting).toBe(false);
  web.fonts.width('A', calibri);
  expect(web.isWaiting).toBe(true);
  await web.load();
  web.fonts.width('AV', calibri);          // which came along
  expect(web.isWaiting).toBe(false);
});

test('a font is still pending while the browser is registering it', async () => {
  const loading = Promise.withResolvers<void>(), registered = Promise.withResolvers<void>();
  vi.spyOn(FontFace.prototype, 'load').mockImplementationOnce(async function (this: FontFace) {
    loading.resolve();
    await registered.promise;
    return this;
  });
  const web = await webFonts(read, { faces: set });
  web.fonts.width('AV', calibri);
  const first = web.load();
  await loading.promise;
  expect(web.isWaiting).toBe(true);
  const other = web.load();
  registered.resolve();
  expect(await Promise.all([first, other])).toEqual([true, true]);
  expect(web.isWaiting).toBe(false);
  expect(faces).toHaveLength(1);
});

test('two that ask at the same time share what is on its way', async () => {
  const web = await webFonts(read, { faces: set });
  web.fonts.width('A', calibri);
  expect(await Promise.all([web.load(), web.load()])).toEqual([true, true]);
  expect(asked.length).toBe(2);
});

test('the fonts that stand in for characters are named for the browser', async () => {
  const web = await webFonts(read, { faces: false }), { fonts } = web;
  expect(cssFamilies('A', calibri, fonts)).toBe('Carlito');
  expect(cssFamilies('A', { family: 'FangSong', size: 1 }, undefined)).toBe("'FangSong'");
  expect(cssFamilies('A', { family: "Bob's 3", size: 1 }, undefined)).toBe("'Bob\\'s 3'");
});

test('patterns for hyphens come when a word of their language does', async () => {
  const web = await webFonts(read, { faces: false }), { fonts, hyphenate } = web;
  expect([hyphenate('xxaxxx', 'nb-NO'), hyphenate('xxaxxx', 'fr')]).toEqual([[], []]);
  expect(await web.load()).toBe(true);
  expect(asked.slice(1)).toEqual(['v1/hyph-no.tex']);
  expect([web.hyphenate('xxaxxx', 'nn'), web.fonts === fonts, web.hyphenate === hyphenate, await web.load()]).toEqual([[2], true, false, false]);
});

test('sets and slices of characters', () => {
  const sets = readSets({ sets: ['20-7e a0', `0+${writeSet([0x101, 0x100, 0x4e00, 0x102])}`] });
  expect([0x20, 0x7e, 0x7f, 0xa0, 0x100, 0x102, 0x103, 0x4e00].map((code) => sets[1]!.has(code))).toEqual([true, true, false, true, true, true, false, true]);
  expect([sets[1]!.includes(sets[0]!), sets[0]!.includes(sets[1]!), unicodeRange(sets[1]!)]).toEqual([true, false, 'U+20-7e,U+a0,U+100-102,U+4e00']);
  const slices = Array.from({ length: 300 }, (_, i) => [0x4e00 + 7 * i, 0x9000 - i]);
  expect(readSlices(JSON.parse(JSON.stringify(writeSlices(slices))), 300).map((codes) => [...codes])).toEqual(slices);
});

test('the names of the fonts come drawn, in one file and without the fonts', async () => {
  const drawn = { Calibri: [40, 'm0 0l3-4z'] }, warn = vi.spyOn(console, 'warn');
  const web = await webFonts(async (path) => { const data = await read(path); return path === 'index.json' ? new TextEncoder().encode(JSON.stringify({ ...PACK, names: true })) : path === 'v1/names.json' ? new TextEncoder().encode(JSON.stringify(drawn)) : data; }, { faces: set });
  missing.add('v1/names.json');
  expect(await web.names!()).toEqual({});
  missing.clear();
  expect(await Promise.all([web.names!(), web.names!()])).toEqual([drawn, drawn]);
  expect([asked, await web.load()]).toEqual([['index.json', 'v1/names.json', 'v1/names.json'], false]);
  expect(await (await webFonts(read, { faces: set })).names!()).toEqual({});  // of a pack without them
  expect([asked.length, warn.mock.calls.length]).toEqual([4, 0]);
  warn.mockRestore();
});
