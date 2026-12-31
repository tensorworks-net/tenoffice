// With a canvas of its own, which has two fonts. test/canvas-fonts.browser.ts tries a real one.
import { describe, expect, test } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import { canvasFonts, type CanvasFontsOptions } from './canvas-fonts.ts';
import { documentFonts, fontsFor } from './document-fonts.ts';
import { readFonts } from './files/index.ts';
import { fontExtent } from '../text/layout/height.ts';

const THAI = 'Noto Sans Thai';           // has nothing but Thai
const WIDTHS: Readonly<Record<string,
  number>> = { [THAI]: 0.7, Carlito: 0.5, 'Source Sans 3': 0.55, monospace: 0.6, serif: 0.45, 'sans-serif': 0.52 };

class FakeContext {
  calls = 0;
  loaded: Readonly<Record<string, number>> = {};
  joins = false;                             // t and i, whatever is asked for, as Firefox and WebKit do
  font = '';
  letterSpacing = '0px';
  fontKerning = 'auto';
  fontVariantCaps = 'normal';
  textRendering = 'auto';
  direction = 'ltr';
  measureText(text: string) {
    this.calls++;
    const all = { ...WIDTHS, ...this.loaded }, [, size = '10', families = ''] = /([\d.]+)px (.*)$/.exec(this.font) ?? [];
    const names = families.split(', ').map((name) => name.replace(/^(['"])(.*)\1$/, '$2')).filter((name) => name in all);
    const widthOf = (letter: string) => all[names.find((name) => name !== THAI || /[\u0e00-\u0e7f]/.test(letter))!]!;
    const kerning = this.fontKerning === 'none' ? 0 : -0.01 * text.length;
    const joined = this.joins ? -0.1 * text.split('ti').length + 0.1 : 0;
    return { width: Number(size) * ([...text].reduce((sum, letter) => sum + widthOf(letter), 0) + kerning + joined)
      + parseFloat(this.letterSpacing) * text.length, fontBoundingBoxAscent: 900, fontBoundingBoxDescent: 300,
      actualBoundingBoxAscent: 500, actualBoundingBoxDescent: 100 };
  }
}
const make = (options?: CanvasFontsOptions) => {
  const context = new FakeContext();
  return { context, fonts: canvasFonts(context as unknown as CanvasRenderingContext2D, options) };
};

describe('fonts of a canvas', () => {
  test('tells how much of its line a text fills', () => {
    expect(make().fonts.ink!('x', { family: 'Carlito', size: 20 })).toEqual({ above: 10, below: 2 });
  });

  test('finds out which families there are, also after measuring in another mode', () => {
    const { fonts } = make();
    fonts.width('text', { family: 'Carlito', size: 10 }, { features: ['-liga', '-kern'] });
    expect(['Calibri', 'Carlito', 'Aptos', 'Nothing'].map((name) => fonts.resolve(name))).toEqual(['Carlito', 'Carlito',
      'Source Sans 3', 'Nothing']);
  });
  test('finds a family that has no Latin letters', () => expect(make().fonts.resolve(THAI)).toBe(THAI));
  test('a listed Tahoma that lacks Thai has the Windows widths for Thai', () => {
    const files = readFonts(tinyFont({ family: 'Tahoma' })), { fonts } = make({ files, isThere: (family) => family === 'Tahoma' });
    expect(fonts.width('ภาษาไทย', { family: 'Tahoma', size: 10 })).toBeCloseTo(41.411);
    expect(fonts.width('AV', { family: 'Tahoma', size: 18, bold: true }, { advanceSteps: 144 })).toBe(24.5);
  });
  test('measures words once, in any size', () => {
    const { context, fonts } = make();
    expect(fonts.width('word', { family: 'Calibri', size: 10 })).toBeCloseTo(4 * 0.49 * 10);
    const { calls } = context;
    expect(fonts.width('word', { family: 'Calibri', size: 20 })).toBeCloseTo(4 * 0.49 * 20);
    expect(context.calls).toBe(calls);
    expect(fonts.width('word', { family: 'Calibri', size: 10 }, { features: ['-kern'] })).toBeCloseTo(20);
  });
  test('PowerPoint rounds every advance, caching the result separately for each size', () => {
    const { fonts } = make(), face = { family: 'Aptos', bold: true, size: 18 }, letters = 'ｶﾀｶﾅ';
    const native = (size: number) => fonts.width(letters, { ...face, size }, { advanceSteps: 8 * size });
    expect(native(18)).toBe(4 * 9.125);
    expect(native(24)).toBe(4 * 12.125);
    expect(fonts.width(letters, face)).toBe(4 * 18 * 1032 / 2048);
    expect(native(18)).toBe(4 * 9.125);
  });
  test('letters that a browser joins against our will are measured and written apart', () => {
    const { context, fonts } = make(), font = { family: 'Carlito', size: 10 }, features = ['-liga', '-clig', '-kern'];
    context.joins = true;
    expect(fonts.width('titanic action', font, { features })).toBeCloseTo(14 * 5);
    expect(fonts.width('ti', font, { features: ['-kern'] })).toBeCloseTo(9);      // it may
    expect(fonts.written!('titanic action', font, { features })).toBe('t\u200citanic act\u200cion');
    expect(fonts.written!('titanic', font)).toBe('titanic');
    expect(make().fonts.written!('titanic', font, { features })).toBe('titanic');
  });
  test('a hyphen where no line ends is one like all others', () => {
    const { fonts } = make(), font = { family: 'Carlito', size: 10 };
    expect(fonts.width('a\u2011b', font)).toBe(fonts.width('a-b', font));
    expect(fonts.written!('a\u2011b', font)).toBe('a-b');
  });
  test('gives a font of Office its own heights and widths, whatever stands in for it', () => {
    const { fonts } = make(), { ascent, descent, lineGap } = fonts.metrics({ family: 'Calibri', size: 100 });
    expect(ascent + descent + lineGap).toBeCloseTo(122.07, 1);
    expect(fonts.width('ab', { family: 'Aptos', size: 100 })).not.toBeCloseTo(108);
    expect(fonts.width('月曜日ｶﾅ', { family: 'Aptos', size: 18 })).toBe(72);
    expect(make({ likeOffice: false }).fonts.width('ab', { family: 'Aptos', size: 100 })).toBeCloseTo(108);
  });
  test('takes what a document says, and the fonts that come with it', () => {
    const { context, fonts } = make(), document = { fonts: { Brought: { embedded: { regular: 'a' } }, Nobody: { alternative: 'Calibri' } },
      media: { a: { type: 'font/ttf', data: tinyFont({ family: 'Brought' }) } } };
    const [face] = documentFonts(document)!.embedded.get('brought') ?? [];
    expect(face!.family).toMatch(/^Brought ./); // a name that no other font has, for the page to give to its FontFace
    context.loaded = { [face!.family]: 0.8 };
    const own = fontsFor(document, fonts), word = (family: string) => own.width('word', { family, size: 10 }, { features: ['-kern'] });
    expect([fonts.resolve('Nobody'), own.resolve('Nobody'), own.resolve('Brought')]).toEqual(['Nobody', 'Carlito', face!.family]);
    expect(word('Brought')).toBeCloseTo(32);
  });
  test('MS Mincho reserves the height of the font that supplies each presentation form in Word', () => {
    const { fonts } = make({ isThere: (family) => family === 'Noto Serif CJK JP' }), font = { family: 'MS Mincho', size: 6 };
    const height = (text: string) => {
      const { ascent, descent } = fontExtent(fonts.metrics(font, text));
      return Math.round((ascent + descent) * 10) / 10;
    };
    expect(['永', '\ufe44', '\ufe4f'].map(height)).toEqual([7.8, 8.6, 10.4]);
    expect(fontExtent(fonts.metrics(font, '\ufe44'), 'slides')).toEqual(fontExtent(fonts.metrics(font), 'slides'));
  });
  test('else the heights the canvas tells',
    () => expect(make().fonts.metrics({ family: 'Unknown', size: 10 })).toMatchObject({ ascent: 9, descent: 3, lineGap: 0, xHeight: 5 }));
  test('and the room between lines, which it does not tell, of the fonts that documents of LibreOffice are in',
    () => expect(make({ isThere: () => true }).fonts.metrics({ family: 'Liberation Serif', size: 100 }).lineGap).toBeCloseTo(4.25));
});
