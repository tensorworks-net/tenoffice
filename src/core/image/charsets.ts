// Text in 8 bits, as WMF files, old binary documents and RTF have it, by the number of the font's character set.

export const SYMBOL = 2;
const MAC = 77;

const ENCODINGS: Readonly<Record<number, string>> = {
  [MAC]: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 130: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254',
  163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250',
};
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
  if (charset === SYMBOL) return { text: String.fromCharCode(...Array.from(bytes, (byte) => (byte < 32 ? byte : 0xf000 + byte))), from: Array.from({ length: bytes.length + 1 }, (_, i) => i) };
  const decoder = new TextDecoder(ENCODINGS[charset] ?? 'windows-1252');
  if (!TWO_BYTES.includes(charset)) return { text: decoder.decode(bytes), from: Array.from({ length: bytes.length + 1 }, (_, i) => i) };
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

// Numbers of glyphs in a font that we may not have. In nearly all fonts that come with Windows, and those made to replace
// them, the first ones are the characters of ASCII in order.
export const glyphText = (glyphs: string): string => glyphs.replace(/[^]/g, (glyph) => {
  const code = glyph.charCodeAt(0) + 29;
  return code >= 32 && code < 127 ? String.fromCharCode(code) : '\ufffd';
});
