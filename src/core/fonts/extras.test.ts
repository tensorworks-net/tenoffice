import { beforeEach, expect, test, vi } from 'vitest';
import { tinyFont, tinyTables } from '../../../test/tiny-font.ts';
import { bytes, concat } from '../package/bytes.ts';
import type { FontPack } from './pack.ts';
import { writeWidths } from './office-fonts.ts';

// What is there is known to a page as a whole, or here to all tests that share these modules: each has its own.
beforeEach(() => { vi.resetModules(); });

const widths = writeWidths({ glyph: (code) => code, advance: () => 400 }), MEASURES = '1000 750 250 220 750 250 220 100 50 250 500 700 0';
const PACK: FontPack = { version: 'v1', sets: ['20 41 56 66 69 915 5e9'], covers: [{ latin: 0 }], slices: {}, families: { Carlito: { r: [0, MEASURES, widths] } } };
const open = async () => (await import('./web.ts')).webFonts(async (path) => (path === 'index.json' ? new TextEncoder().encode(JSON.stringify(PACK)) : tinyFont({ family: 'Web' })), { faces: false });
const candara = { family: 'Candara', size: 10 }, arial = { family: 'Arial', size: 10 };

test('what most pages do without comes along with the fonts, once a text has asked for it', async () => {
  const { extra, missingExtras } = await import('./extras.ts'), [web, other] = [await open(), await open()];
  web.fonts.width('A', arial);
  await web.load();
  expect(missingExtras()).toEqual([]);                       // a text in Latin letters and a usual font
  expect(await web.load()).toBe(false);

  const before = web.fonts.width('A', candara);
  expect(missingExtras()).toEqual(['office']);
  expect(await web.load()).toBe(true);
  expect(web.fonts.width('A', candara)).not.toBe(before);
  expect(web.fonts.width('שש', arial)).toBeCloseTo(10);                                 // that font has no such letter
  expect(await web.load()).toBe(true);
  expect(web.fonts.width('שש', arial)).toBeCloseTo(13.887, 2);
  expect(extra('syllables')).toBeUndefined();
  web.fonts.width('क', arial);
  await web.load();
  expect(extra('syllables')).toBeDefined();
  expect(await web.load()).toBe(false);

  // What one has loaded is a reason for another to set its text again.
  const { fonts } = other;
  expect([await other.load(), other.fonts === fonts, await other.load()]).toEqual([true, false, false]);
});

test('the PowerPoint kern table is loaded on demand and invalidates the first measurement', async () => {
  const { missingExtras } = await import('./extras.ts'), web = await open();
  const face = { family: 'Aptos', size: 18 }, text = 'aaaa', options = { advanceSteps: 144 };
  web.fonts.width(text, face);
  expect(missingExtras()).not.toContain('slideKerning');
  const before = web.fonts.width(text, face, options);
  expect(missingExtras()).toContain('slideKerning');
  expect(await web.load()).toBe(true);
  expect(web.fonts.width(text, face, options)).not.toBe(before);
  expect(web.fonts.width(text, face, options)).toBe(4 * 9.625);
});

test('a font that is packed waits for what unpacks it', async () => {
  const { addDocumentFonts, documentFonts } = await import('./document-fonts.ts'), { missingExtras, provide } = await import('./extras.ts');
  const { readFonts } = await import('./font-file.ts');
  const header = concat([bytes('u4', 90, 8, 0x20001, 4), new Uint8Array(18), bytes('u2', 0x504c), new Uint8Array(46), new Uint8Array(8)]);
  const document = { fonts: { Own: { embedded: { regular: 'own' } } }, media: { own: { type: 'application/x-fontdata', data: header } } };
  const [face] = documentFonts(document)!.embedded.get('own')!;
  expect([face!.isPacked, face!.data.length, missingExtras()]).toEqual([true, 0, ['unpack']]);
  provide({ unpack: () => tinyTables() });
  vi.stubGlobal('FontFace', class { load = async () => this; });
  await addDocumentFonts(document, { add: () => {} });
  vi.unstubAllGlobals();
  expect(readFonts(face!.data)[0]!.glyph(0x41)).toBe(2);
});

test('smaller files are made by what a PDF brings', async () => {
  const { loadExtra, missingExtras } = await import('./extras.ts'), { readFonts } = await import('./font-file.ts'), [font] = readFonts(tinyFont());
  expect(font!.outline(2)).toEqual([]);
  expect(() => font!.subset([2])).toThrow(/not been loaded/);
  await Promise.all(missingExtras().map(loadExtra));
  expect(font!.outline(2)).toHaveLength(5);
  await loadExtra('subset');
  expect(readFonts(font!.subset([2]))[0]!.outline(2)).toEqual(font!.outline(2));
});
