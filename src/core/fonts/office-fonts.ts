// The measures of fonts that Office documents name and that we may not have, so that lines are as high and words as
// wide as they would be with them. Whatever stands in for them is stretched to fit when it is drawn.
import { AVERAGE_WIDTHS } from './average-widths.ts';
import { entryOf } from '../entries.ts';
import type { Font } from '../paint/scene.ts';
import type { FontFile } from './font-file.ts';
import { extra } from './extras.ts';
import { baseLetter, DIGITS, WIDTH_CHARACTERS } from './office-characters.ts';
import { OFFICE_DATA } from './office-data.ts';
import { kerningOf } from './office-pairs.ts';

// All in parts of the font's size, as in `FontMetrics`.
export interface OfficeFont {
  // ascent, descent, line gap, underline position and thickness, strike position, x-height, capital height
  readonly heights: readonly number[];
  readonly eastAsian: boolean;
  readonly across?: readonly [ascent: number, descent: number];
  // A taller face may supply the presentation forms that are missing from this one.
  readonly borrowedLine?: (text: string) => readonly [number, number] | undefined;
  // undefined: not known, for fonts that have a replacement with the same widths, or for other scripts. Kerned but for '-kern'
  width(text: string, features?: readonly string[]): number | undefined;
  readonly average: number | undefined;    // of the small letters
}

const PLAIN = /^[\x20-\x7e]*$/;
const SAMPLE = 'abcdefghijklmnopqrstuvwxyz';
// What fills the whole square in the fonts of East Asia, however wide their letters are. In the one for Japanese menus
// only the Chinese characters do.
const SQUARE = /^[\p{Script=Han}\u3000-\u303f\u3041-\u3096\u30a0-\u30ff\uff01-\uff5e]$/u, HAN = /^\p{Script=Han}$/u, HANGUL = /^[\uac00-\ud7a3]$/;
// In MS Mincho and MS Gothic the punctuation between East Asian letters can take
// either a whole square or half, irrespective of the font that supplies the glyph.
// Measured in Word's word-unicode and word-unicode2 PDFs and the MS Gothic font.
const FIXED_JAPANESE = new Set(['ms gothic', 'ms mincho']);
// Malgun Gothic's brackets are narrower than its Hangul, in both weights. In 2048ths
// of an em, from the font's horizontal metrics and Word's word-stops-compress2 (EA6f).
const KOREAN_BRACKETS = [['〈〉', 1110], ['《》', 1221], ['「」', 1169], ['『』', 1059], ['【】', 1061], ['〔〕', 999]] as const;
const FULL = /^[§¨°±´¶×÷‐―‖‘’“”†‡‥…‰′″※⁑℃№℡Å\u2610-\u2612\u309b-\u309f\uff5f\uff60\uffe0-\uffe6]$/;
const HALF = /^[\x20-\x7e\u00a0-\u00ffˇˉ\u2010-\u2027\u2030-\u2049∶\uff61-\uff9f]$/;
const YU_GOTHIC = [0.8799, 0.2222] as const, JHENG_HEI = [1.0757, 0.2544] as const;
const TALL_FORMS = /[\ufe30\ufe31\ufe33\ufe35-\ufe44\ufe59-\ufe5e]/, TALL_LINES = /[\ufe34\ufe4f]/;
// Word takes the brackets and dashes from Yu Gothic, the two low lines from Microsoft JhengHei (word-unicode2).
const borrowedLine = (text: string) => TALL_LINES.test(text) ? JHENG_HEI : TALL_FORMS.test(text) ? YU_GOTHIC : undefined;
function fixedJapanese(text: string): number | undefined {
  if (PLAIN.test(text)) return text.length / 2;
  let sum = 0;
  for (const char of baseLetter(text).replaceAll('\u00ad', '')) {
    if (SQUARE.test(char) || FULL.test(char) || TALL_FORMS.test(char) || TALL_LINES.test(char)) sum++;
    else if (HALF.test(char)) sum += 0.5;
    else return undefined;
  }
  return sum;
}

// Fonts that were not there to be measured, drawn on the same square as one that was: East Asian fonts of one time are
// alike in this. The Chinese ones also have letters half as wide as they are high, as that has.
const SAME_SQUARE: Readonly<Record<string, string>> = {
  simhei: 'simsun', fangsong: 'simsun', kaiti: 'simsun', 'ms pmincho': 'ms mincho', batang: 'simsun', gulim: 'simsun',
  dotum: 'simsun', gungsuh: 'simsun', pmingliu: 'mingliu', 'dfkai-sb': 'simsun',
};
const OWN_WIDTHS = new Set(['ms pmincho', 'batang', 'gulim', 'dotum', 'gungsuh', 'pmingliu', 'dfkai-sb']);

// Horizontal measures and letter heights from the font descriptors in Word's PDF of word-mixed-heights.docx.
// Its line heights agree with word-unicode2.docx G5, G7, G12, G15 and G16. Use the full tables when available.
const HEIGHTS: Readonly<Record<string, string>> = {
  'yu mincho': '8799 2222 5000 1250 500 2500 4700 7420 E|',
  meiryo: '10601 4399 0 1250 500 2500 5520 7360 E|',
  dengxian: '8101 2319 0 1250 500 2500 4970 6880 E|',
  mingliu: '8008 1992 1992 1250 500 2500 4300 6590 E|',
};

// The width of each of WIDTH_CHARACTERS, written as two digits, or once if they are all the same.
export function readWidths(text: string, unit: number): Map<string, number> {
  const at = (i: number): number => ((DIGITS.indexOf(text[2 * i]!) << 6) | DIGITS.indexOf(text[2 * i + 1]!)) * unit;
  return new Map(text ? Array.from(WIDTH_CHARACTERS, (char, i) => [char, at(text.length === 2 ? 0 : i)]) : []);
}
// 0 for characters that the font does not have.
export function writeWidths(font: Pick<FontFile, 'glyph' | 'advance'>, scale = 1): string {
  const values = Array.from(WIDTH_CHARACTERS, (char) => { const glyph = font.glyph(char.codePointAt(0)!); return glyph && Math.min(4095, Math.round(font.advance(glyph) * scale)); });
  const isOne = values.every((value) => value === values[0]);
  return (isOne ? values.slice(0, 1) : values).map((value) => DIGITS[value >> 6]! + DIGITS[value & 63]!).join('');
}
export const isSquare = (char: string): boolean => SQUARE.test(char) || HANGUL.test(char);

const known = new Map<string, OfficeFont | undefined>();

type OfficeStyle = Pick<Font, 'family' | 'bold' | 'italic'>;

// The average width of a font's letters, as it says itself, in parts of its size.
export const averageOfOffice = ({ family, bold = false, italic = false }: OfficeStyle): number | undefined => {
  const width = entryOf(AVERAGE_WIDTHS, family.toLowerCase())?.[(bold ? 1 : 0) + (italic ? 2 : 0)];
  return width && width / 1000;
};

export function officeFont({ family, bold = false, italic = false }: OfficeStyle): OfficeFont | undefined {
  const name = family.toLowerCase(), style = (bold ? 1 : 0) + (italic ? 2 : 0), key = `${style}${name}`;
  if (!known.has(key)) {
    const more = dataOf(name) ? OFFICE_DATA : extra('office'); // or it may be one of the rarer ones
    if (!more) return undefined;
    known.set(key, read(name, style));
  }
  return known.get(key);
}

const dataOf = (name: string): string | undefined => {
  const like = entryOf(SAME_SQUARE, name) ?? name;
  return entryOf(OFFICE_DATA, like) ?? entryOf(extra('office') ?? {}, like) ?? entryOf(HEIGHTS, like);
};

function read(name: string, style: number): OfficeFont | undefined {
  if (Object.hasOwn(SAME_SQUARE, name)) {
    const like = read(entryOf(SAME_SQUARE, name)!, 0);
    return like && OWN_WIDTHS.has(name) ? { ...like, width: () => undefined, average: undefined } : like;
  }
  const styles = dataOf(name)?.split('/');
  if (!styles) return undefined;
  // A style the font does not have is made of the nearest one, without changing its widths.
  const part = [style, style & 1, style & 2, 0].map((i) => styles[i]).find(Boolean)!;
  const [heights, widths = ''] = part.split('|'), codes = readWidths(widths, 1 / 2048);
  const values = (heights || styles[0]!.split('|')[0]!).split(' '), eastAsian = values[8] === 'E';
  const square = name === 'ms ui gothic' ? HAN : SQUARE, fixed = FIXED_JAPANESE.has(name), korean = name === 'malgun gothic';
  if (korean) for (const [pair, width] of KOREAN_BRACKETS) for (const bracket of pair) codes.set(bracket, width / 2048);
  const width = (text: string, features?: readonly string[]): number | undefined => {
    if (fixed) return fixedJapanese(text);
    if (!codes.size) return undefined;
    let sum = 0;
    for (const char of PLAIN.test(text) ? text : baseLetter(text).replaceAll('\u00ad', '')) {
      const one = codes.get(char) ?? (eastAsian && (square.test(char) || korean && HANGUL.test(char)) ? 1 : undefined);
      if (!one) return undefined;
      sum += one;
    }
    return text.length < 2 || features?.includes('-kern') ? sum : sum - (kerningOf({ family: name, bold: (style & 1) > 0, italic: style > 1 })?.(text) ?? 0);
  };
  const sample = width(SAMPLE, ['-kern']);
  // Yu Gothic and Yu Mincho have the same horizontal measures, despite their different Windows metrics (G5 and G6).
  return { heights: values.slice(0, 8).map((value) => Number(value) / 10000), eastAsian, width,
    ...(name === 'yu gothic' && { across: YU_GOTHIC }), ...(fixed && { borrowedLine }), average: sample && sample / SAMPLE.length };
}
