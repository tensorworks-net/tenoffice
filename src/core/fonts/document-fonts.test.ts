import { describe, expect, test, vi } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import type { FontInfo, OfficeDocument } from '../document/document.ts';
import { fileFonts, readFonts } from './files/index.ts';
import { addDocumentFonts, documentFonts, fontsFor } from './document-fonts.ts';
import { heightsOf } from './file-fonts.ts';
import { FontFile } from './font-file.ts';
import { isItself } from './substitutes.ts';

const documentWith = (fonts: Record<string, FontInfo>, files: Record<string, Uint8Array> = {}): Pick<OfficeDocument, 'fonts' | 'media'> =>
  ({ fonts, media: Object.fromEntries(Object.entries(files).map(([id, data]) => [id, { type: 'font/ttf', data }])) });
const all = fileFonts(['Gelasio', 'Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'Carlito']
  .flatMap((family, i) => readFonts(tinyFont({ family, wider: 10 * i }))), { likeOffice: false });
const at = (family: string) => ({ family, size: 10 });

describe('what a document says about its fonts', () => {
  test('stands in for one that is missing: the alternative and what is like it, or its kind', () => {
    const fonts = fontsFor(documentWith({
      'Foundry Form Sans': { alternative: 'Bell MT', family: 'swiss' }, Nobody: { panose: '02020603050405020304' },
      Typed: { family: 'modern', pitch: 'fixed' }, Both: { alternative: 'Unheard Of; Liberation Mono' },
    }), all);
    expect(['Foundry Form Sans', 'Nobody', 'Typed', 'Both', 'Unknown'].map(fonts.resolve.bind(fonts)))
      .toEqual(['Gelasio', 'Liberation Serif', 'Liberation Mono', 'Liberation Mono', 'Liberation Sans']);
    expect(fonts.width('AV', at('Foundry Form Sans'))).toBe(all.width('AV', at('Gelasio')));
  });
  test('but our table knows better what is as wide', () =>
    expect(fontsFor(documentWith({ Calibri: { alternative: 'Liberation Mono' } }), all).resolve('Calibri')).toBe('Carlito'));
  test('for a font of East Asia what Windows takes by its characters, with the measures of that', () => {
    const fonts = fileFonts(['Liberation Serif', 'Noto Serif CJK SC'].flatMap((family) => readFonts(tinyFont({ family }))));
    const own = fontsFor(documentWith({ 'STSongti-SC-Regular': { charset: '86' }, Other: { charset: '86', alternative: 'Liberation Serif' } }), fonts);
    expect(own.resolve('STSongti-SC-Regular')).toBe('Noto Serif CJK SC');
    expect(own.metrics(at('STSongti-SC-Regular')).ascent).toBe(fonts.metrics(at('SimSun')).ascent);
    expect(own.metrics(at('Other')).ascent).not.toBe(fonts.metrics(at('SimSun')).ascent);
  });
  test('in a presentation Calibri for one that nobody knows, as in PowerPoint', () => {
    const fonts = fontsFor({ ...documentWith({ Nobody: { panose: '02020603050405020304' }, Typed: { family: 'modern', pitch: 'fixed' }, Other: { alternative: 'Bell MT' } }), slides: [] }, all);
    expect(['Nobody', 'Typed', 'ITC Officina Sans Book', 'Other', 'Times', 'Verdana'].map(fonts.resolve.bind(fonts)))
      .toEqual(['Carlito', 'Carlito', 'Carlito', 'Gelasio', 'Liberation Serif', all.resolve('Verdana')]);
    expect(fontsFor({ media: {}, slides: [] }, all).resolve('Nobody')).toBe('Carlito');
  });
  test('PowerPoint takes Calibri for missing Bitstream Vera in a theme and Cambria for a Roman face outside it', () => {
    const here = fileFonts(['DejaVu Sans', 'DejaVu Serif', 'Carlito', 'Caladea'].flatMap((family) => readFonts(tinyFont({ family }))));
    const sans = 'Bitstream Vera Sans', serif = 'Bitstream Vera Serif', said = documentWith({ [sans]: { family: 'roman' }, [serif]: { family: 'roman' } });
    const slides = { ...said, slides: [] }, themed = { ...slides, themes: { main: { major: { latin: sans }, minor: { latin: sans } } } };
    const own = fontsFor(themed, here);
    expect([sans, serif].map(own.resolve.bind(own))).toEqual(['Carlito', 'Caladea']);
    expect(own.width('Hello', at(sans))).toBe(here.width('Hello', at('Calibri')));
    expect(fontsFor(slides, here).resolve(sans)).toBe('Caladea'); // changing the theme without changing the font table
    expect(fontsFor(said, here).resolve(sans)).toBe('DejaVu Sans');
    expect(fontsFor({ media: {}, slides: [] }, here).resolve(sans)).toBe('Carlito');
    expect(fontsFor(themed, fileFonts(readFonts(tinyFont({ family: sans })))).resolve(sans)).toBe(sans);
  });
  test('PowerPoint 2021 uses Microsoft YaHei for missing LiSu, keeping SimSun when explicitly requested', () => {
    const here = fileFonts(['Noto Serif CJK SC', 'Noto Sans CJK SC'].flatMap((family) => readFonts(tinyFont({ family }))));
    const said = documentWith({ 隶书: { charset: '86', family: 'modern', pitch: 'fixed' }, 宋体: { charset: '86' } });
    const own = fontsFor({ ...said, slides: [] }, here);
    expect(['隶书', 'LiSu', '宋体'].map(own.resolve.bind(own))).toEqual(['Noto Sans CJK SC', 'Noto Sans CJK SC', 'Noto Serif CJK SC']);
    expect(own.metrics(at('隶书')).ascent).toBe(here.metrics(at('Microsoft YaHei')).ascent);
    expect(fontsFor(said, here).resolve('隶书')).toBe('Noto Serif CJK SC');
  });
  test('in a document of Word Cambria for a roman one that nobody knows and Calibri for others, but first what the file itself names', () => { // asked of Word 2021
    const here = fileFonts(['Caladea', 'Carlito', 'Selawik', 'Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'DejaVu Sans'].flatMap((family, i) => readFonts(tinyFont({ family, wider: 10 * i }))));
    const said = { ...documentWith({ Nobody: { family: 'roman' }, Typed: { family: 'modern', pitch: 'fixed' }, Slim: { panose: '02020603050405020304' }, 'Gill Sans': { alternative: 'Segoe UI', family: 'swiss' },
      'Courier 12cpi': { family: 'modern' }, 'Verdana, arial': { alternative: 'Times New Roman', family: 'swiss' }, Arial: { alternative: 'Courier New' } }), kind: 'word' };
    const names = [...Object.keys(said.fonts!), 'Not in the table'], word = fontsFor({ ...said, settings: {} }, here);
    expect(names.map(word.resolve.bind(word))).toEqual(['Caladea', 'Carlito', 'Carlito', 'Selawik', 'Liberation Mono', 'Liberation Serif', 'Liberation Sans', 'Caladea']);
    expect(['Nobody', 'Slim', 'Gill Sans'].map((name) => word.metrics(at(name)).ascent)).toEqual(['Cambria', 'Calibri', 'Segoe UI'].map((name) => here.metrics(at(name)).ascent));
    const writer = fontsFor({ ...said, settings: { textRules: 'writer' } }, here);
    expect(['Nobody', 'Slim'].map(writer.resolve.bind(writer))).toEqual(['Liberation Serif', 'Liberation Serif']);
  });
  test('one of several names in a row has its own measures', () => {
    const here = fileFonts(readFonts(tinyFont({ family: 'DejaVu Sans' })));
    expect(here.width('Hello', at('Verdana, arial'))).toBe(here.width('Hello', at('Verdana')));
  });
  test('nothing said, nothing new', () => {
    expect(fontsFor({ media: {} }, all)).toBe(all);
    expect(fontsFor(documentWith({ Arial: {}, Foo: { family: 'auto', pitch: 'variable', charset: '00', alternative: 'foo' } }), all)).toBe(all);
  });
  test('the same fonts as long as the document says the same', () => {
    const document = documentWith({ Foo: { family: 'roman' } }), fonts = fontsFor(document, all);
    expect(fonts).not.toBe(all);
    expect(fontsFor({ ...document, media: {} }, all)).toBe(fonts);
    expect(fontsFor(document, fonts)).toBe(fonts);
    expect(fontsFor({ ...document, fonts: { ...document.fonts } }, all)).not.toBe(fonts);
  });
});

describe('fonts in the file of a document', () => {
  const data = tinyFont({ family: 'Anything', wider: 300 }), bold = tinyFont({ family: 'Anything', wider: 500 });
  const document = documentWith({ House: { embedded: { regular: 'a', bold: 'b' } }, Broken: { embedded: { regular: 'c' }, family: 'roman' } },
    { a: data, b: bold, c: data.slice(0, 20) });

  test('are used where the font is missing, each face', () => {
    const fonts = fontsFor(document, all), [file, boldFile] = [data, bold].map((each) => readFonts(each)[0]!);
    expect(fonts.width('A', at('House'))).toBeCloseTo((file!.advance(file!.glyph(0x41)) / 1000) * 10, 9);
    expect(fonts.width('A', { ...at('House'), bold: true })).toBeCloseTo((boldFile!.advance(boldFile!.glyph(0x41)) / 1000) * 10, 9);
    expect(fonts.metrics(at('House')).ascent).toBeCloseTo(heightsOf(file!)[0]! * 10, 9);
    expect(fonts.file!(at('House'))).toBeInstanceOf(FontFile);
  });
  test('under a name that no other document has', () => {
    const name = fontsFor(document, all).resolve('House'), other = documentWith({ House: { embedded: { regular: 'a' } } }, { a: bold });
    expect(name).toMatch(/^House [\da-f]{8}$/);
    expect(isItself('House', name)).toBe(true);
    expect(fontsFor(other, all).resolve('House')).not.toBe(name);
    expect(documentFonts(document)!.embedded.get('house')).toMatchObject([{ family: name, weight: 'normal' }, { family: name, weight: 'bold' }]);
  });
  test('not where the font is here, nor if they are damaged', () => {
    expect(fontsFor(documentWith({ Carlito: { embedded: { regular: 'a' } } }, { a: data }), all).resolve('Carlito')).toBe('Carlito');
    expect(fontsFor(document, all).resolve('Broken')).toBe('Liberation Serif');
  });
  test('are given to the browser once, but for those that it refuses', async () => {
    vi.stubGlobal('FontFace', class {
      readonly name: string;
      constructor(family: string, _data: unknown, { weight }: FontFaceDescriptors) { this.name = `${family} ${weight}`; }
      async load() { if (this.name.endsWith('bold')) throw new Error('no'); return this; }
    });
    const added: unknown[] = [], warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), set = { add: (face: unknown) => added.push(face) };
    const own = documentWith({ House: { embedded: { regular: 'a', bold: 'b' } } }, { a: data, b: bold });
    await addDocumentFonts(own, set);
    await addDocumentFonts(own, set);
    expect([added.length, warn.mock.calls.length]).toEqual([1, 1]);
    warn.mockRestore();
    vi.unstubAllGlobals();
  });
  test('go into a PDF only if they may be edited with, not just looked at', () => {
    const mayPassOn = (rights: number, borrowed: boolean) => readFonts(tinyFont({ family: 'X', rights }), borrowed)[0]!.measures.embeddable;
    expect([0, 2, 4, 8].map((rights) => mayPassOn(rights, true))).toEqual([true, false, false, true]);
    expect([0, 2, 4, 8].map((rights) => mayPassOn(rights, false))).toEqual([true, false, true, true]);
    const viewOnly = documentWith({ House: { embedded: { regular: 'a' } } }, { a: tinyFont({ family: 'X', rights: 4 }) });
    const [run] = fontsFor(viewOnly, all).shape!('A', at('House'));
    expect(run!.face.measures.embeddable).toBe(false);
  });
});
