import { expect, test } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import { fileFonts, readFonts } from './files/index.ts';
import { lettersOf } from './office-letters.ts';
import { fontExtent } from '../text/layout/height.ts';
import { officeFont } from './office-fonts.ts';
import { solid } from '../paint/scene.ts';
import { layoutParagraph } from '../text/layout.ts';

const width = (family: string, text: string, rest: { bold?: boolean; italic?: boolean } = {}, isSerif = false): number | undefined => {
  const value = lettersOf({ family, ...rest }, isSerif)?.width(text);
  return value && Math.round(value * 1e4) / 1e4;
};

// What the fonts themselves say, shaped, in parts of their size.
test('letters are as wide as in the fonts of Office', () => {
  expect(['שלום', 'السَّلام', 'الإسلام', 'می\u200cشود', '٣٤'].map((text) => width('Arial', text))).toEqual([2.0024, 1.8833, 2.2202, 2.2827, 1.0518]);
  expect(width('Tahoma', 'ภาษาไทย')).toBe(4.1411);
  expect(width('Times New Roman', 'السلام', { bold: true })).toBe(1.9609);
});
test('letters of Arabic stand closer in some fonts, or share a sign', () => {
  // shaped: 0.655, 0.667, 0.463, 0.624
  expect(['في', 'لى', 'را', 'رة'].map((text) => width('Calibri', text))).toEqual([0.6572, 0.666, 0.4673, 0.624]);
  expect(width('Arial', 'را')).toBe(Math.round((width('Arial', 'ر')! + width('Arial', 'ا')!) * 1e4) / 1e4);
});
test('marks take no room, and letters are joined over them', () => expect(width('Arial', 'שָׁלוֹם')).toBe(width('Arial', 'שלום')));
test('a Tahoma with only some scripts keeps its own Latin widths and borrows the others at their Windows widths', () => {
  const faces = readFonts(tinyFont({ family: 'Tahoma' })), font = { family: 'Tahoma', size: 10 };
  const fonts = fileFonts(faces), plain = fileFonts(faces, { likeOffice: false });
  expect(fonts.width('AV', font)).toBe(plain.width('AV', font));
  const bold = { ...font, size: 18, bold: true }, options = { advanceSteps: 144 };
  expect(fonts.width('AV', bold, options)).toBe(24.5);
  expect(fonts.width('AV', bold, options)).not.toBe(plain.width('AV', bold, options));
  expect(fonts.width('가나다', font)).toBe(30);
  expect(fonts.width('AV가나다', font)).toBeCloseTo(plain.width('AV', font) + 30);
  for (const text of ['เราภาษาไทย', 'שלום']) {
    expect(fonts.width(text, font)).toBeCloseTo(lettersOf(font, false)!.width(text)! * font.size);
    expect(fonts.width(text, font)).not.toBeCloseTo(plain.width(text, font));
    expect(fonts.metrics(font, text)).toEqual(fonts.metrics(font));
  }
});
test('slanted ones that a font does not have are as wide as its upright ones', () => {
  expect(width('Arial', 'السلام', { italic: true })).toBe(width('Arial', 'السلام'));
  expect(width('Arial', 'السلام', { bold: true, italic: true })).toBe(width('Arial', 'السلام', { bold: true }));
});
test('a font without a script takes them from Arial or Times New Roman, Thai from Tahoma', () => {
  expect(width('Garamond', 'שלום', {}, true)).toBe(width('Times New Roman', 'שלום'));
  expect(width('Verdana', 'שלום')).toBe(width('Arial', 'שלום'));
  expect(width('Garamond', 'ภาษา', {}, true)).toBe(width('Tahoma', 'ภาษา'));
});
test('a taller font lends a vertical CJK form to one line and leaves the others alone', () => {
  const faces = readFonts(tinyFont({ family: 'Noto Serif CJK JP' })), fonts = fileFonts(faces);
  const style = { font: { latin: 'MS Mincho' }, size: 6, fill: solid([0, 0, 0, 1]) };
  // Same widths and break positions as the labels S ja-JP in Word's PDF of word-unicode2, second page.
  const heights = (char: string) => layoutParagraph({ inlines: [{ text: '永'.repeat(40) + char + '永永永', style }], mark: style },
    { fonts, width: 240 }).lines.map(({ height }) => Math.round(height * 10) / 10);
  expect(heights('永')).toEqual([7.8, 7.8]);
  expect(heights('\ufe44')).toEqual([7.8, 8.6]);
  expect(heights('\ufe4f')).toEqual([7.8, 10.4]);
  const other = fileFonts(faces, { lineMeasures: 'hhea' }), font = { family: 'MS Mincho', size: 6 };
  expect(other.metrics(font, '\ufe44')).toEqual(other.metrics(font, '永'));
});

test('Calibri borrows the line metrics of missing numbers in Word without changing slide or cell metrics', () => {
  const fonts = fileFonts(readFonts(tinyFont({ family: 'Carlito' }))), font = { family: 'Calibri', size: 11 };
  const height = (text: string) => {
    const metrics = fonts.metrics(font, text), { ascent, descent } = fontExtent(metrics);
    expect(fontExtent(metrics, 'cells')).toEqual({ ascent: metrics.ascent, descent: metrics.descent });
    const slide = fontExtent(metrics, 'slides');
    expect(slide.ascent + slide.descent).toBeCloseTo(13.2, 3);
    return Math.round((ascent + descent) * 100) / 100;
  };
  expect(['4', '四', '⑷', '陆', '叁', '사', 'ㄹ', '४', 'चार'].map(height))
    .toEqual([13.43, 14.3, 14.3, 19.02, 15.76, 19.02, 19.02, 18.48, 18.48]);
  expect(fonts.metrics(font, '4').wordLine).toBeUndefined();
});

test('Calibri counters use Malgun Gothic, Mangal or Angsana New widths where the measures are known', () => {
  const face = officeFont({ family: 'Calibri' })!;
  expect(face.width('열하나')).toBe(3);
  expect(face.width('ㄱ')).toBe(1);
  expect(face.width('३४')).toBe(2136 / 2048);
  expect(face.width('चार')).toBe((1442 + 534 + 960) / 2048);
  expect(face.width('ग्यारह')).toBeUndefined();  // conjuncts need shaping
  expect(width('Angsana New', 'กข')).toBe(0.7939);
  expect(width('Angsana New', 'กข')).not.toBe(width('Tahoma', 'กข'));
});

test('text in a font that stands in is as wide and as high as it would be', () => {
  const fonts = fileFonts([readFonts(tinyFont({ family: 'Liberation Sans' }))[0]!]), arial = { family: 'Arial', size: 10 };
  expect(fonts.width('שלום', arial)).toBeCloseTo(20.024);
  expect(fonts.width('A שלום V', arial)).toBeCloseTo(fonts.width('A ', arial) + 20.024 + fonts.width(' V', arial));
  expect(fonts.metrics(arial, 'שלום')).toEqual(fonts.metrics(arial));
  const { ascent, descent } = fonts.metrics({ family: 'Tahoma', size: 10 });
  expect(fonts.metrics(arial, 'ภาษา')).toMatchObject({ ascent, descent });
  expect(fonts.metrics(arial, ' ')).toEqual(fonts.metrics(arial));
  expect(fonts.width('שלום', { family: 'Unheard Of', size: 10 })).toBeCloseTo(20); // not known: its own sign for what is missing
});
