// How the bytes of an RTF file are text: by the code page of the document, or of the font the text is in.
import { encodingOf } from '../../core/package/codepage.ts';
import type { FontInfo } from '../model.ts';

// The code pages of \fcharset. 1 is the document's own.
const CODEPAGES: Readonly<Record<number, number>> = {
  0: 1252, 77: 10000, 78: 932, 79: 949, 80: 936, 81: 950, 83: 1255, 84: 1256, 85: 1253, 86: 1254, 87: 874, 88: 1250, 89: 10007,
  128: 932, 129: 949, 130: 1361, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 179: 1256, 180: 1256, 181: 1255,
  186: 1257, 204: 1251, 222: 874, 238: 1250, 254: 437, 255: 850,
};
const SYMBOL = 2;
export const SYMBOL_PAGE = 42;             // what Windows calls the encoding of symbol fonts

const SYMBOL_FONTS = /^(symbol|wingdings|webdings|zapf ?dingbats|marlett|monotype sorts|mt extra)\b/i;

export function codepageOf(charset: number | undefined, font: string, document: number): number {
  if (charset === SYMBOL || ((charset ?? 0) < SYMBOL && SYMBOL_FONTS.test(font))) return SYMBOL_PAGE;
  return CODEPAGES[charset ?? 1] ?? document;
}

const EAST_ASIAN = new Set([932, 936, 949, 950, 1361, 51932, 51936, 54936]), COMPLEX = new Set([874, 1255, 1256]);
export const scriptOfPage = (codepage: number): 'eastAsian' | 'complex' | undefined =>
  (EAST_ASIAN.has(codepage) ? 'eastAsian' : COMPLEX.has(codepage) ? 'complex' : undefined);

// The upper halves of the encodings of DOS, for which there are no decoders.
const DOS: Readonly<Record<number, string>> = {
  437: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0',
  850: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0',
  852: 'ÇüéâäůćçłëŐőîŹÄĆÉĹĺôöĽľŚśÖÜŤťŁ×čáíóúĄąŽžĘę¬źČş«»░▒▓│┤ÁÂĚŞ╣║╗╝Żż┐└┴┬├─┼Ăă╚╔╩╦╠═╬¤đĐĎËďŇÍÎě┘┌█▄ŢŮ▀ÓßÔŃńňŠšŔÚŕŰýÝţ´\u00ad˝˛ˇ˘§÷¸°¨˙űŘř■\u00a0',
};

const decoders = new Map<number, TextDecoder>();

export function decode(bytes: Uint8Array, codepage: number): string {
  let plain = true;
  for (const byte of bytes) if (byte > 0x7f) { plain = false; break; }
  if (codepage === SYMBOL_PAGE) return symbols(bytes);
  if (plain && bytes.length < 200) return String.fromCharCode(...bytes);
  const upper = DOS[codepage];
  if (upper) return Array.from(bytes, (byte) => (byte < 0x80 ? String.fromCharCode(byte) : upper[byte - 0x80])).join('');
  let decoder = decoders.get(codepage);
  if (!decoder) decoders.set(codepage, (decoder = new TextDecoder(encodingOf(codepage), { ignoreBOM: true })));
  return decoder.decode(bytes);
}

// Symbol fonts have their characters at U+F000 and up. A space is a space in all of them.
function symbols(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte <= 32 ? byte : 0xf000 + byte);
  return text;
}

// Whether a second byte follows this one.
export const isTwoByte = (codepage: number): boolean => scriptOfPage(codepage) === 'eastAsian';

// The character set to write for a font, as \fcharset has it: that of its document, else symbols for those known to have them.
// Some documents call a font of letters one of symbols; if RTF did so too, its letters would become symbols. LibreOffice's own
// symbols have the places that Unicode gives them, and letters beside them.
const TEXT_FONTS = /^(starsymbol|opensymbol|times|arial|calibri|cambria|courier|helvetica|verdana|tahoma|georgia|aptos|garamond|book antiqua)\b/i;
export function charsetOfFont(name: string, { charset = '', panose = '' }: FontInfo = {}): number {
  const own = parseInt(charset, 16);
  if (own > 1 && (own !== SYMBOL || !(TEXT_FONTS.test(name) || /^0[234]/.test(panose)))) return own;
  return SYMBOL_FONTS.test(name) ? SYMBOL : 0;
}
