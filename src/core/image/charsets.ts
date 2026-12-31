// Text that is not in Unicode: in 8 bits, as WMF files, old binary documents and RTF have it, by the number of the font's
// character set, or by the numbers of glyphs.
import type { Fonts } from '../fonts/fonts.ts';
import { encodingOf } from '../package/codepage.ts';

export const SYMBOL = 2;
const MAC = 77;

const ENCODINGS: Readonly<Record<number, string>> = {
  [MAC]: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 130: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254',
  163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250',
};
const CHARSETS = new Map(Object.entries(ENCODINGS).map(([charset, encoding]) => [encoding, Number(charset)]));
export const charsetFor = (codepage: number): number | undefined => CHARSETS.get(encodingOf(codepage));

// For labels that need no mapping from characters back to byte offsets.
const decoders = new Map<string, TextDecoder>();
export function decodeCharacters(bytes: Uint8Array, charset: number): string {
  if (charset === SYMBOL) return Array.from(bytes, (byte) => String.fromCharCode(byte < 32 ? byte : 0xf000 + byte)).join('');
  const encoding = ENCODINGS[charset] ?? 'windows-1252';
  let decoder = decoders.get(encoding);
  if (!decoder) decoders.set(encoding, decoder = new TextDecoder(encoding));
  return decoder.decode(bytes);
}

// In these a first byte from here on announces a second one. Shift JIS has single bytes in between.
const TWO_BYTES = [128, 129, 130, 134, 136];
const isLead = (byte: number, charset: number): boolean => byte > 0x80 && byte < 0xff && !(charset === 128 && byte >= 0xa0 && byte < 0xe0);

// Symbol fonts have their characters at U+F000 and up, whatever the file says.
export const symbolCharacters = (text: string): string => text.replace(/[\u0020-\u00ff]/g, (character) => String.fromCharCode(0xf000 + character.charCodeAt(0)));

export interface DecodedText {
  readonly text: string;
  readonly from: readonly number[];        // for every UTF-16 unit the byte it starts at, and at the end how many there are
}

export function decodeBytes(bytes: Uint8Array, charset: number): DecodedText {
  if (!TWO_BYTES.includes(charset)) return { text: decodeCharacters(bytes, charset), from: Array.from({ length: bytes.length + 1 }, (_, i) => i) };
  const decoder = new TextDecoder(ENCODINGS[charset] ?? 'windows-1252');
  let text = '';
  const from: number[] = [];
  for (let at = 0; at < bytes.length; ) {
    const length = isLead(bytes[at]!, charset) && at + 1 < bytes.length ? 2 : 1;
    const character = decoder.decode(bytes.subarray(at, at + length));
    for (let i = 0; i < character.length; i++) from.push(at);
    text += character;
    at += length;
  }
  return { text, from: [...from, bytes.length] };
}

// ---- glyphs ----

// The order of the glyphs in Apple's fonts, from the third one on: Mac Roman, and then what it lacks. Microsoft kept to it
// until 2006.
const USUAL = new TextDecoder('macintosh').decode(Uint8Array.from({ length: 95 + 128 }, (_, i) => i + (i < 95 ? 32 : 33))) + 'ŁłŠšŽž¦ÐðÝýÞþ−×¹²³½¼¾₣ĞğİŞşĆćČčđ';
const OTHER_ORDER = /^(Calibri|Cambria|Candara|Consolas|Constantia|Corbel|Segoe|Aptos)/i;

// Office writes the signs of its formulas that come in several sizes like this. What they are follows from the formulas.
const MATH = new Map(Object.entries({
  932: '/', 958: '√', 963: '∑', 1516: '∫', 1731: '⟨⟩', 1735: '⎛⎜⎝⎞⎟⎠⎡⎢⎣⎤⎥⎦⎧⎨⎩⎪⎫⎬⎭', 3415: '/', 3427: '[[[[]]]](((())))', 3452: '⟨⟨⟨⟨⟩⟩⟩⟩', 3495: '√√√', 4666: '()()()()()()()', 4698: '|',
}).flatMap(([first, signs]) => Array.from(signs, (sign, i) => [Number(first) + i, sign] as const)));

const characters = new WeakMap<object, ReadonlyMap<number, string>>();
function charactersOf(font: { glyph(code: number): number }): ReadonlyMap<number, string> {
  let known = characters.get(font) as Map<number, string> | undefined;
  if (known) return known;
  characters.set(font, known = new Map());
  for (let code = 32; code < 0xfffe; code++) {
    const glyph = code >= 0xd800 && code < 0xe000 ? 0 : font.glyph(code);
    if (glyph && !known.has(glyph)) known.set(glyph, String.fromCharCode(code));
  }
  return known;
}

// Text that is given by the numbers of its glyphs. The font itself can tell what they are, if it is here. Otherwise the
// usual order has to do, and what is not in it is left out.
export function glyphText(glyphs: string, family: string, fonts: Fonts): string {
  const file = fonts.resolve(family) === family ? fonts.file?.({ family, size: 1 }) : undefined, own = file && charactersOf(file);
  const isMath = family === 'Cambria Math', isUsual = !OTHER_ORDER.test(family);
  return glyphs.replace(/[^]/g, (character) => {
    const glyph = character.charCodeAt(0), sign = isMath ? MATH.get(glyph) : undefined;
    return sign ?? (own ? own.get(glyph) : isUsual ? USUAL[glyph - 3] : undefined) ?? ' ';
  });
}
