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
  // undefined: not known, for fonts that have a replacement with the same widths, or for other scripts. Kerned but for '-kern'
  width(text: string, features?: readonly string[]): number | undefined;
  readonly average: number | undefined;    // of the small letters
}

const PLAIN = /^[\x20-\x7e]*$/;
const SAMPLE = 'abcdefghijklmnopqrstuvwxyz';
// What fills the whole square in the fonts of East Asia, however wide their letters are. In the one for Japanese menus
// only the Chinese characters do.
const SQUARE = /^[\p{Script=Han}\u3000-\u303f\u3041-\u3096\u30a0-\u30ff\uff01-\uff5e]$/u, HAN = /^\p{Script=Han}$/u, HANGUL = /^[\uac00-\ud7a3]$/;
// And the boxes to check, which Word takes from these.
const BOXES = /^[\u2610-\u2612]+$/, WITH_BOXES = new Set(['ms gothic', 'ms mincho']);

// Fonts that were not there to be measured, drawn on the same square as one that was: East Asian fonts of one time are
// alike in this. The Chinese ones also have letters half as wide as they are high, as that has. Of DengXian, which Word
// has used for Chinese since 2016, only this much is known: at 10.5 points a line of it fits into one of 15.6 on its grid.
const SAME_SQUARE: Readonly<Record<string, string>> = {
  simhei: 'simsun', fangsong: 'simsun', kaiti: 'simsun', 'ms pmincho': 'ms mincho', batang: 'simsun', gulim: 'simsun',
  dotum: 'simsun', gungsuh: 'simsun', dengxian: 'simsun', mingliu: 'simsun', pmingliu: 'simsun', 'dfkai-sb': 'simsun',
};
const OWN_WIDTHS = new Set(['ms pmincho', 'batang', 'gulim', 'dotum', 'gungsuh', 'dengxian', 'mingliu', 'pmingliu', 'dfkai-sb']);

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
  return entryOf(OFFICE_DATA, like) ?? entryOf(extra('office') ?? {}, like);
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
  const square = name === 'ms ui gothic' ? HAN : SQUARE;
  const width = (text: string, features?: readonly string[]): number | undefined => {
    if (WITH_BOXES.has(name) && BOXES.test(text)) return text.length;
    if (!codes.size) return undefined;
    let sum = 0;
    for (const char of PLAIN.test(text) ? text : baseLetter(text).replaceAll('\u00ad', '')) {
      const one = codes.get(char) ?? (eastAsian && square.test(char) ? 1 : undefined);
      if (!one) return undefined;
      sum += one;
    }
    return text.length < 2 || features?.includes('-kern') ? sum : sum - (kerningOf({ family: name, bold: (style & 1) > 0, italic: style > 1 })?.(text) ?? 0);
  };
  const sample = width(SAMPLE, ['-kern']);
  return { heights: values.slice(0, 8).map((value) => Number(value) / 10000), eastAsian, width, average: sample
    && sample / SAMPLE.length };
}
