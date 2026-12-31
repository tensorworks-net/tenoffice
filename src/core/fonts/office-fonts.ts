// The measures of fonts that Office documents name and that we may not have, so that lines are as high and words as
// wide as they would be with them. Whatever stands in for them is stretched to fit when it is drawn.
import { AVERAGE_WIDTHS } from './average-widths.ts';
import { entryOf } from '../entries.ts';
import type { Font } from '../paint/scene.ts';
import type { FontFile } from './font-file.ts';
import { extra } from './extras.ts';
import { baseLetter, DIGITS, gothicCharacters, kanaCharacters, minchoCharacters, SLIDE_FAMILIES, SLIDE_KERNED, SLIDE_SYMBOLS, WIDTH_CHARACTERS } from './office-characters.ts';
import { OFFICE_DATA } from './office-data.ts';
import { OFFICE_ADVANCES, OFFICE_SYMBOLS } from './office-advances-data.ts';
import { GOTHIC_SIGNS, PG_KANA, UI_KANA } from './office-gothic-data.ts';
import { type Closer, kerningOf } from './office-pairs.ts';
import type { SlideAdjustment } from './slide-kerning.ts';
import { hangulWidth } from './letterings.ts';

// All in parts of the font's size, as in `FontMetrics`.
export interface OfficeFont {
  // ascent, descent, line gap, underline position and thickness, strike position, x-height, capital height
  readonly heights: readonly number[];
  readonly eastAsian: boolean;
  readonly across?: readonly [ascent: number, descent: number];
  // Word uses the line metrics of the face supplying a missing glyph.
  readonly borrowedLine?: (text: string) => BorrowedLine | undefined;
  // undefined: not known, for fonts that have a replacement with the same widths, or for other scripts. Kerned but for '-kern'
  width(text: string, features?: readonly string[], advanceSteps?: number): number | undefined;
  readonly average: number | undefined;    // of the small letters
}

function asciiWidths(letters: ReadonlyMap<string, number>): Float64Array {
  const widths = new Float64Array(127);
  for (let i = 32; i <= 126; i++) widths[i] = letters.get(String.fromCharCode(i)) ?? 0;
  return widths;
}

const PLAIN = /^[\x20-\x7e]*$/;
const SAMPLE = 'abcdefghijklmnopqrstuvwxyz';
// What fills the whole square in the fonts of East Asia, however wide their letters are. In proportional Japanese
// Gothic and Mincho only the Chinese characters do.
const SQUARE = /^[\p{Script=Han}\u3000-\u303f\u3041-\u3096\u30a0-\u30ff\uff01-\uff5e]$/u, HAN = /^\p{Script=Han}$/u;
const HANGUL = /^[\u1100-\u11ff\u3131-\u318e\uac00-\ud7a3]$/;
const HALF_KANA = /^[\uff61-\uff9f]$/;
// These Office faces borrow East Asian glyphs. The substitute's Latin proportions do not
// apply to the whole squares and half-width kana that PowerPoint obtains from MS Gothic.
const BORROWS_GOTHIC = new Set(['aptos', 'aptos display', 'aptos narrow', 'calibri light']);
// In MS Mincho and MS Gothic the punctuation between East Asian letters can take
// either a whole square or half, irrespective of the font that supplies the glyph.
// Measured in Word's word-unicode and word-unicode2 PDFs and the MS Gothic font.
const FIXED_JAPANESE = new Set(['ms gothic', 'ms mincho']);
// Malgun Gothic's brackets are narrower than its Hangul, in both weights. In 2048ths
// of an em, from the font's horizontal metrics and Word's word-stops-compress2 (EA6f).
const KOREAN_BRACKETS = [['〈〉', 1110], ['《》', 1221], ['「」', 1169], ['『』', 1059], ['【】', 1061], ['〔〕', 999]] as const;
const FULL = /^[§¨°±´¶×÷‐―‖‘’“”†‡‥…‰′″※⁑℃№℡Å\u2610-\u2612\u309b-\u309f\uff5f\uff60\uffe0-\uffe6]$/;
const HALF = /^[\x20-\x7e\u00a0-\u00ffˇˉ\u2010-\u2027\u2030-\u204a\u20a0-\u20b1∶⋅\uff61-\uff9f]$/;
// In 2048ths of a square, U+204B to U+205E as isolated signs between two ideographs in PowerPoint.
// The last one and the later currency signs come from Courier New.
const MORE_SIGNS = [939, 853, 853, 853, 438, 1632, 2048, 1248, 1644, 1632, 1398, 950, 1600, 1312, 1068, 470, 1312, 2048, 469, 1227];
const YU_GOTHIC = [0.8799, 0.2222] as const, JHENG_HEI = [1.0757, 0.2544] as const;
const TALL_FORMS = /[\ufe30\ufe31\ufe33\ufe35-\ufe44\ufe59-\ufe5e]/, TALL_LINES = /[\ufe34\ufe4f]/;
interface BorrowedLine {
  readonly heights: readonly [number, number];
  readonly eastAsian: boolean;
}
// Word takes the brackets and dashes from Yu Gothic, the two low lines from Microsoft JhengHei (word-unicode2).
const YU = { heights: YU_GOTHIC, eastAsian: true }, JHENG = { heights: JHENG_HEI, eastAsian: true };
const japaneseLine = (text: string): BorrowedLine | undefined => TALL_LINES.test(text) ? JHENG : TALL_FORMS.test(text) ? YU : undefined;

// Word's PDFs of word-page-number-formats and word-page-number-formats2 give
// these fonts for the letters and numbers missing from Calibri. In particular
// Mangal has no extra leading, while the East Asian fonts do.
const MALGUN = { heights: [1.0884, 0.2417], eastAsian: true } as const;
const MANGAL = { heights: [1.2412, 0.4385], eastAsian: false } as const;
const MS_GOTHIC = { heights: [0.8594, 0.1406], eastAsian: true } as const;
const gothicLine = (text: string): BorrowedLine | undefined =>
  /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/.test(text) ? MALGUN
  : /[\u3000-\u30ff\u3400-\u9fff\uff01-\uff9f]/.test(text) ? MS_GOTHIC : undefined;
const calibriLine = (text: string): BorrowedLine | undefined =>
  /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/.test(text) ? MALGUN
  : /[\u0900-\u097f]/.test(text) ? MANGAL
  : /[贰陆]/.test(text) ? JHENG : /[叁零]/.test(text) ? YU
  : /[\u2474-\u249b\u3041-\u30ff\u4e00-\u9fff\uff01-\uff9f]/.test(text) ? MS_GOTHIC : undefined;

// In 2048ths of an em, U+0905 through U+0939 of the same Mangal subset. Only
// measure independent letters and their known marks. Leave conjuncts to shaping.
const MANGAL_LETTERS = [
  1602, 2148, 1122, 1122, 1174, 1496, 1816, 1496, 1228, 1228, 1228, 1228, 2148, 2148, 2148, 2148,
  1602, 1708, 1428, 1388, 1176, 1442, 1602, 1602, 1704, 1442, 1176, 1282, 1122, 1176, 1640, 1362,
  1442, 1176, 1442, 1388, 1388, 1228, 1602, 1228, 1496, 1496, 1388, 960, 960, 1496, 1602, 1602,
  1228, 1494, 1228, 1496, 1122,
];
function mangalWidth(text: string): number | undefined {
  let width = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0x905 && code <= 0x939) width += MANGAL_LETTERS[code - 0x905]!;
    else if (code >= 0x966 && code <= 0x96f) width += 1068;
    else if (code === 0x903) width += 640;
    else if (code === 0x93e || code === 0x940 || code === 0x94b || code === 0x94c) width += 534;
    else if (code === 0x95c) width += 1122;
    else if (code === 0x20) width += 1024;
    else if (code !== 0x901 && code !== 0x902 && code !== 0x942 && code !== 0x947 && code !== 0x948) return undefined;
  }
  return width / 2048;
}

function fixedJapanese(text: string): number | undefined {
  if (PLAIN.test(text)) return text.length / 2;
  let sum = 0;
  for (const char of baseLetter(text).replaceAll('\u00ad', '')) {
    if (SQUARE.test(char) || HANGUL.test(char) || FULL.test(char) || TALL_FORMS.test(char) || TALL_LINES.test(char)) sum++;
    else if (HALF.test(char)) sum += 0.5;
    else if (char >= '\u204b' && char <= '\u205e') sum += MORE_SIGNS[char.charCodeAt(0) - 0x204b]! / 2048;
    else if (char >= '\u20b2' && char <= '\u20bf') sum += 1227 / 2048;
    else return undefined;
  }
  return sum;
}

// Related East Asian fonts can share line heights. The advances measured in PowerPoint take precedence
// for proportional Mincho and the Chinese and Korean faces whose Latin letters differ.
const SAME_SQUARE: Readonly<Record<string, string>> = {
  simhei: 'simsun', fangsong: 'simsun', kaiti: 'simsun', 'ms pmincho': 'ms mincho', batang: 'simsun', gulim: 'simsun',
  pmingliu: 'mingliu', 'dfkai-sb': 'simsun',
};
const OWN_WIDTHS = new Set(['dfkai-sb']);

// Where a family has no bold face PowerPoint makes one: 8/2048 of an em wider for the letters that all fill a square or half
// of one, and narrower for the others. Measured with 412 characters at 256 pt, and within 1/1000 of an em.
type Bolder = (width: number, char: string) => number;
const wider: Bolder = (width) => width + 8 / 2048;
const narrower: Bolder = (width) => width * 0.9805 + 1 / 2048;
// The Korean faces borrow these from MS Gothic.
const NOT_KOREAN = /[〄々〆〇〒〘-〟ゔ-ゖ゛-゠ヷ-ヿ｡-ﾟ]/;
const korean: Bolder = (width, char) => NOT_KOREAN.test(char) ? wider(width, char) : width * 0.9805 + 2 / 2048;
const MADE_BOLD: Readonly<Record<string, Bolder>> = {
  'ms gothic': wider, 'ms mincho': wider, simsun: wider, nsimsun: wider, simhei: wider, fangsong: wider, kaiti: wider,
  dotum: korean, gungsuh: korean, 'yu gothic light': narrower,
};
function madeBold(font: OfficeFont, change: Bolder): OfficeFont {
  return { ...font, width(text, features, steps) {
    if (!steps) return font.width(text, features);
    let sum = 0;
    for (const char of text) {
      const one = font.width(char, features);
      if (one === undefined) return undefined;
      sum += Math.round(change(one, char) * steps);
    }
    return sum / steps;
  } };
}

// Horizontal measures and letter heights from the font descriptors in Word's PDF of word-mixed-heights.docx.
// Its line heights agree with word-unicode2.docx G5, G7, G12, G15 and G16. Use the full tables when available.
const HEIGHTS: Readonly<Record<string, string>> = {
  'yu mincho': '8799 2222 5000 1250 500 2500 4700 7420 E|',
  meiryo: '10601 4399 0 1250 500 2500 5520 7360 E|',
  dengxian: '8101 2319 0 1250 500 2500 4970 6880 E|',
  mingliu: '8008 1992 1992 1250 500 2500 4300 6590 E|',
  // The Thai and Hindi labels in word-page-number-formats.docx.
  'angsana new': '9409 4099 0 1250 500 2500 2830 4370|',
  mangal: '12412 4385 0 1250 500 2500 4200 7410|',
};

// The width of each character, written as two digits, or once if they are all the same.
export function readWidths(text: string, unit: number, characters = WIDTH_CHARACTERS): Map<string, number> {
  const at = (i: number): number => ((DIGITS.indexOf(text[2 * i]!) << 6) | DIGITS.indexOf(text[2 * i + 1]!)) * unit;
  return new Map(text ? Array.from(characters, (char, i) => [char, at(text.length === 2 ? 0 : i)]) : []);
}
// 0 for characters that the font does not have.
export function writeWidths(font: Pick<FontFile, 'glyph' | 'advance'>, scale = 1, characters = WIDTH_CHARACTERS): string {
  const values = Array.from(characters, (char) => { const glyph = font.glyph(char.codePointAt(0)!); return glyph && Math.min(4095, Math.round(font.advance(glyph) * scale)); });
  const isOne = values.every((value) => value === values[0]);
  return (isOne ? values.slice(0, 1) : values).map((value) => DIGITS[value >> 6]! + DIGITS[value & 63]!).join('');
}
export const isSquare = (char: string): boolean => SQUARE.test(char) || HANGUL.test(char);

const known = new Map<string, OfficeFont | undefined>();
const noPairs: Closer = () => 0;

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
  const font = readFace(name, style), change = (style & 1) === 1 ? entryOf(MADE_BOLD, name) : undefined;
  return font && change ? madeBold(font, change) : font;
}

function readFace(name: string, style: number): OfficeFont | undefined {
  const measured = entryOf(OFFICE_ADVANCES, name)?.split('/');
  if (!measured && Object.hasOwn(SAME_SQUARE, name)) {
    const like = readFace(entryOf(SAME_SQUARE, name)!, 0);
    return like && OWN_WIDTHS.has(name) ? { ...like, width: hangulWidth, average: undefined } : like;
  }
  const styles = dataOf(name)?.split('/');
  if (!styles) return undefined;
  // A style the font does not have is made of the nearest one, without changing its widths.
  const part = [style, style & 1, style & 2, 0].map((i) => styles[i]).find(Boolean)!;
  const [heights, widths = '', kana = ''] = part.split('|'), gothic = name === 'ms ui gothic' || name === 'ms pgothic';
  const mincho = name === 'ms pmincho', bold = (style & 1) === 1;
  const advances = measured?.[style] || measured?.[style & 1] || measured?.[0];
  // PowerPoint synthesizes a narrower bold face for Calibri Light. Even metrically equivalent
  // substitutes can round to different eighths of a point or kern different punctuation.
  const slideOnly = name === 'cambria' || name === 'arial' || name === 'calibri' || name === 'times new roman' || (name === 'calibri light' && bold);
  const forSlides = slideOnly ? advances : undefined;
  const codes = gothic ? readWidths(GOTHIC_SIGNS, 1 / 2048, gothicCharacters(false))
    : readWidths(forSlides ? widths : advances || widths, 1 / 2048, mincho ? minchoCharacters() : WIDTH_CHARACTERS);
  if (gothic) for (const [letter, width] of readWidths(name === 'ms ui gothic' ? UI_KANA : PG_KANA, 1 / 2048, gothicCharacters(true))) codes.set(letter, width);
  for (const [letter, width] of readWidths(kana, 1 / 2048, kana && kanaCharacters())) codes.set(letter, width);
  const values = (heights || styles[0]!.split('|')[0]!).split(' '), eastAsian = values[8] === 'E';
  const square = gothic || mincho || kana ? HAN : SQUARE, fixed = FIXED_JAPANESE.has(name), korean = name === 'malgun gothic';
  const borrows = BORROWS_GOTHIC.has(name), cells = eastAsian || borrows;
  // PowerPoint's bold Japanese and Korean faces have their own advances even for full-width letters.
  const narrow = bold && name === 'yu mincho', koreanBold = bold && (name === 'batang' || name === 'gulim');
  const synthetic = bold && (gothic || mincho || borrows);
  const squareWidth = narrow ? 2009 / 2048 : koreanBold ? 2010 / 2048 : synthetic ? 2056 / 2048 : 1;
  const halfWidth = narrow ? 1005 / 2048 : synthetic || (bold && (korean || name === 'gulim' || name === 'dengxian')) ? 1032 / 2048 : 0.5;
  if (bold && (gothic || mincho)) for (const [letter, width] of codes) if (width) codes.set(letter, width + 1 / 256);
  if (korean) for (const [pair, width] of KOREAN_BRACKETS) for (const bracket of pair) codes.set(bracket, width / 2048);
  const slidePairs = SLIDE_KERNED.includes(name);
  let slideCodes: Map<string, number> | undefined, signs: Map<string, number> | undefined;
  let ascii: Float64Array | undefined, slideAscii: Float64Array | undefined;
  let adjust: SlideAdjustment | undefined, closer: Closer | undefined;
  const width = (text: string, features?: readonly string[], steps?: number): number | undefined => {
    if (fixed) return fixedJapanese(text);
    if (name === 'calibri' && /^[\u0900-\u097f]/.test(text)) return mangalWidth(text);
    if (name === 'mangal' && !codes.size) return mangalWidth(text);
    if (name === 'angsana new' && !codes.size && text === ' ') return 338 / 2048;
    const letters = steps && forSlides ? (slideCodes ??= readWidths(forSlides, 1 / 2048)) : codes;
    if (!letters.size && !cells) return hangulWidth(text);
    const simple = PLAIN.test(text), plain = simple ? text : steps && slidePairs ? slideLetters(text) : baseLetter(text).replaceAll('\u00ad', '');
    let sum = 0;
    if (simple && letters.size) {
      const table = letters === codes ? (ascii ??= asciiWidths(letters)) : (slideAscii ??= asciiWidths(letters));
      for (let i = 0; i < plain.length; i++) {
        const one = table[plain.charCodeAt(i)]!;
        if (!one) return undefined;
        sum += steps ? Math.round(one * steps) : one;
      }
    } else for (const char of plain) {
      const code = char.charCodeAt(0);
      // Common ideographs fill a cell without a map lookup, as do the kana in non-proportional faces.
      const whole = cells && ((code >= 0x4e00 && code < 0xa000)
        || (square === SQUARE && ((code >= 0x3041 && code <= 0x3096) || (code >= 0x30a0 && code <= 0x30ff))));
      let one = whole ? squareWidth : letters.get(char) ?? (cells && square.test(char) ? squareWidth
        : HANGUL.test(char) ? (koreanBold ? 2009 / 2048 : 1) : cells && HALF_KANA.test(char) ? halfWidth : undefined);
      if (one === undefined && steps && slidePairs) {
        signs ??= readWidths(entryOf(OFFICE_SYMBOLS, name)?.split('/')[style] ?? '', 1 / 2048, SLIDE_SYMBOLS);
        one = signs.get(char);
      }
      if (!one) return undefined;
      sum += steps ? Math.round(one * steps) : one;
    }
    const kern = plain.length > 1 && !features?.includes('-kern');
    if (steps) {
      if (kern && slidePairs) {
        adjust ??= extra('slideKerning')?.(name, style);
        if (adjust) return (sum + adjust(plain, steps)) / steps;
      }
      sum /= steps;
    }
    if (!kern) return sum;
    closer ??= kerningOf({ family: name, bold, italic: style > 1 }) ?? (extra('pairs') ? noPairs : undefined);
    return sum - (closer?.(text) ?? 0);
  };
  const sample = width(SAMPLE, ['-kern']);
  // Yu Gothic and Yu Mincho have the same horizontal measures, despite their different Windows metrics (G5 and G6).
  const borrowedLine = fixed ? japaneseLine : name === 'calibri' ? calibriLine : borrows ? gothicLine : undefined;
  return { heights: values.slice(0, 8).map((value) => Number(value) / 10000), eastAsian, width,
    ...(name === 'yu gothic' && { across: YU_GOTHIC }), ...(borrowedLine && { borrowedLine }), average: sample && sample / SAMPLE.length };
}

// Unicode normalization maps the Greek question mark to a semicolon, losing its own Windows kerning pairs.
const slideLetters = (text: string): string =>
  (text.includes('\u037e') ? text.split('\u037e').map(baseLetter).join('\u037e') : baseLetter(text)).replaceAll('\u00ad', '').replaceAll('\u2011', '-');
