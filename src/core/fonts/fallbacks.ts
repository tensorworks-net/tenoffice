// Where to look for characters that a font does not have: families for each script, first those that go with a font
// with serifs or without. (A browser has a list of its own; this one is for fonts from files.)
import { scriptOfName } from './east-asian.ts';
import type { EastAsianScript, FontKind } from './substitutes.ts';

const pair = (sans: string, serif = ''): readonly [sans: readonly string[], serif: readonly string[]] =>
  [sans.split(', '), [...(serif ? serif.split(', ') : []), ...sans.split(', ')]];

const JAPANESE = pair('Noto Sans CJK JP, Noto Sans JP, Yu Gothic, MS Gothic, IPAGothic',
  'Noto Serif CJK JP, Noto Serif JP, Yu Mincho, MS Mincho, IPAMincho');
const CHINESE = pair('Noto Sans CJK SC, Noto Sans SC, Microsoft YaHei, SimHei', 'Noto Serif CJK SC, Noto Serif SC, SimSun');
const TRADITIONAL = pair('Noto Sans CJK TC, Noto Sans TC, Microsoft JhengHei', 'Noto Serif CJK TC, Noto Serif TC, PMingLiU');
const KOREAN = pair('Noto Sans CJK KR, Noto Sans KR, Malgun Gothic', 'Noto Serif CJK KR, Noto Serif KR, Batang');
const SYMBOLS = pair('Segoe UI Symbol, Noto Sans Symbols, Noto Sans Symbols2, Noto Sans Symbols 2, Noto Sans Math, DejaVu Sans, OpenSymbol, STIX Two Math, Cambria Math');
const EMOJI = pair('Noto Color Emoji, Segoe UI Emoji, Apple Color Emoji, Noto Emoji, Segoe UI Symbol, Noto Sans Symbols2');
const GENERAL = pair('Arial, Liberation Sans, Noto Sans, Segoe UI, DejaVu Sans',
  'Times New Roman, Liberation Serif, Noto Serif, DejaVu Serif');
// Arabic letters are the same in Arial as in Times New Roman, and small. Naskh is 14% wider than they are, Noto Sans Arabic
// 27%; but that is as wide as the letters of Tahoma and Segoe UI (95%), and looks like them. Amiri is as wide as Arial, but
// goes down twice as far.
const ARABIC = pair('Arial, Times New Roman, Noto Naskh Arabic, Amiri, Noto Sans Arabic, DejaVu Sans');
const ARABIC_SANS = pair('Segoe UI, Tahoma, Noto Sans Arabic, DejaVu Sans, Noto Naskh Arabic, Arial');
const SANS_IN_ARABIC = /^(tahoma|segoe ui|dejavu sans|noto sans|dubai)/i;
const LAST = ['Noto Sans Symbols', 'Noto Sans Symbols2', 'Noto Sans Math', 'DejaVu Sans', 'Noto Sans CJK SC', 'Noto Sans',
  'Arial Unicode MS'];

const noto = (script: string, others = '', serif = true) => pair(`Noto Sans ${script}${others && `, ${others}`}`, serif ? `Noto Serif ${script}` : '');

const OF_SCRIPT: readonly (readonly [first: number, last: number, families: ReturnType<typeof pair>])[] = [
  [0x0530, 0x058f, noto('Armenian')], [0x0590, 0x05ff, noto('Hebrew', 'Arial, Liberation Sans, DejaVu Sans')],
  [0x0600, 0x06ff, ARABIC],
  [0x0700, 0x074f, noto('Syriac', '', false)], [0x0750, 0x077f, ARABIC],
  [0x0780, 0x07bf, noto('Thaana', '', false)], [0x08a0, 0x08ff, ARABIC],
  [0x0900, 0x097f, noto('Devanagari', 'Nirmala UI, Mangal')], [0x0980, 0x09ff, noto('Bengali', 'Nirmala UI')],
  [0x0a00, 0x0a7f, noto('Gurmukhi', 'Nirmala UI')], [0x0a80, 0x0aff, noto('Gujarati', 'Nirmala UI')],
  [0x0b00, 0x0b7f, noto('Oriya', 'Nirmala UI', false)],
  [0x0b80, 0x0bff, noto('Tamil', 'Nirmala UI')], [0x0c00, 0x0c7f, noto('Telugu', 'Nirmala UI')],
  [0x0c80, 0x0cff, noto('Kannada', 'Nirmala UI')], [0x0d00, 0x0d7f, noto('Malayalam', 'Nirmala UI')],
  [0x0d80, 0x0dff, noto('Sinhala', 'Nirmala UI')],
  [0x0e00, 0x0e7f, noto('Thai', 'Leelawadee UI, Tahoma')], [0x0e80, 0x0eff, noto('Lao', 'Leelawadee UI')],
  [0x0f00, 0x0fff, pair('Noto Serif Tibetan, Microsoft Himalaya')], [0x1000, 0x109f, noto('Myanmar', 'Myanmar Text')],
  [0x10a0, 0x10ff, noto('Georgian', 'Segoe UI, DejaVu Sans')],
  [0x1100, 0x11ff, KOREAN], [0x1200, 0x139f, noto('Ethiopic', 'Ebrima')], [0x13a0, 0x13ff, noto('Cherokee', 'Gadugi', false)],
  [0x1400, 0x167f, noto('Canadian Aboriginal', 'Gadugi, Euphemia', false)], [0x1780, 0x17ff, noto('Khmer', 'Leelawadee UI')],
  [0x1800, 0x18af, noto('Mongolian', 'Mongolian Baiti', false)],
  [0x2100, 0x2bff, SYMBOLS], [0x2d30, 0x2d7f, noto('Tifinagh', 'Ebrima', false)], [0x2e80, 0x303f, CHINESE],
  [0x3040, 0x30ff, JAPANESE], [0x3100, 0x312f, TRADITIONAL], [0x3130, 0x318f, KOREAN], [0x31a0, 0x31bf, TRADITIONAL],
  [0x31f0, 0x33ff, JAPANESE], [0x3400, 0x9fff, CHINESE],
  [0xa4d0, 0xa4ff, noto('Lisu', 'Segoe UI', false)], [0xa980, 0xa9df, noto('Javanese', 'Javanese Text', false)],
  [0xa960, 0xa97f, KOREAN], [0xac00, 0xd7ff, KOREAN], [0xf000, 0xf0ff, SYMBOLS], [0xf900, 0xfaff, CHINESE],
  [0xfb1d, 0xfb4f, noto('Hebrew', 'Arial, DejaVu Sans')],
  [0xfb50, 0xfdff, ARABIC], [0xfe30, 0xfe4f, CHINESE],
  [0xfe70, 0xfefc, ARABIC], [0xff00, 0xffef, JAPANESE],
  [0x1d400, 0x1d7ff, pair('Cambria Math, STIX Two Math, Noto Sans Math')],
  [0x1f000, 0x1f0ff, SYMBOLS], [0x1f100, 0x1faff, EMOJI], [0x20000, 0x3ffff, CHINESE],
];

// What characters of a font for one East Asian language are to be looked for in.
const OF_LANGUAGE: Readonly<Record<EastAsianScript, ReturnType<typeof pair>>> = { Jpan: JAPANESE, Hang: KOREAN, Hans: CHINESE, Hant: TRADITIONAL };
const OF_ONE_LANGUAGE = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u;
const EAST_ASIAN = new Set([JAPANESE, CHINESE, TRADITIONAL, KOREAN]);

// What a font has in the area for private use nobody else has there: another font would show something that is not meant. Only at
// U+F000 to U+F0FF there are the signs of the fonts for symbols.
const isPrivate = (code: number): boolean => (code >= 0xe000 && code <= 0xf8ff && (code < 0xf000 || code > 0xf0ff)) || code >= 0xf0000;

export function fallbackFamilies(code: number, kind: FontKind = 'sans', family = ''): readonly string[] {
  if (isPrivate(code)) return [];
  const which = kind === 'serif' ? 1 : 0;
  let script = OF_SCRIPT.find(([first, last]) => code >= first && code <= last)?.[2];
  if (script && EAST_ASIAN.has(script) && !OF_ONE_LANGUAGE.test(String.fromCodePoint(code))) {
    const meant = scriptOfName(family);
    if (meant) script = OF_LANGUAGE[meant];
  }
  if (script === ARABIC && SANS_IN_ARABIC.test(family)) script = ARABIC_SANS;
  return [...(script?.[which] ?? []), ...GENERAL[which], ...LAST];
}

