// The table of fonts ([MS-DOC] 2.9.82, 2.9.286), which formatting refers to by number.
import { entryOf } from '../../core/entries.ts';
import { Reader } from '../../core/image/reader.ts';
import { decodeBytes } from '../../core/image/charsets.ts';
import { decodeText } from '../../core/package/codepage.ts';
import { readUtf16 } from '../../core/ole/records.ts';
import type { FontInfo } from '../model.ts';
import { Bytes } from './bytes.ts';
import { attributeOf } from './extra.ts';

export interface Font {
  readonly name: string;
  readonly charset: number;
  readonly info: FontInfo;
}

const FAMILIES = ['auto', 'roman', 'swiss', 'modern', 'script', 'decorative'] as const, PITCHES = ['default', 'fixed', 'variable'] as const;
const DEFAULT_CHARSET = 1, SYMBOL_CHARSET = 2;
const hex = (bytes: Iterable<number>): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();

// The model keeps these as .docx has them: that it is a font of pixels, and in 24 bytes which characters and languages it has.
const TRUE_TYPE = 4, NOT_TRUE_TYPE = '<w:notTrueType/>';
const SIGNATURE = ['usb0', 'usb1', 'usb2', 'usb3', 'csb0', 'csb1'] as const;
const signatureOf = (numbers: readonly number[]): string =>
  (numbers.some(Boolean) ? `<w:sig ${SIGNATURE.map((part, i) => `w:${part}="${numbers[i]!.toString(16).toUpperCase().padStart(8, '0')}"`).join(' ')}/>` : '');

// `codepage`: that of the names in files from before Unicode, which also know less of a font.
export function readFonts(data: Uint8Array | undefined, codepage?: number): Font[] {
  const fonts: Font[] = [];
  if (!data) return fonts;
  const reader = new Reader(data).skip(codepage === undefined ? 4 : 2);
  while (reader.left > 6) {
    const entry = reader.sub(Math.min(reader.u8(), reader.left));
    if (entry.left < 5) {
      fonts.push({ name: '', charset: 0, info: {} });
      continue;
    }
    const id = entry.u8(), charset = entry.skip(2).u8(), other = entry.u8();
    let name: string, alternative = '', panose = '', extra = '';
    if (codepage === undefined) {
      if (!(id & TRUE_TYPE)) extra = NOT_TRUE_TYPE;
      if (entry.left > 34) panose = hex(entry.bytes(10));
      if (entry.left > 24) extra += signatureOf(entry.list(6, 4, (own) => own.u32()));
      const names = entry.bytes(entry.left);
      name = wholeName(readUtf16(names), charset);
      if (other) alternative = wholeName(readUtf16(names.subarray(other * 2)), charset);
    } else {
      const names = entry.bytes(entry.left), text = (from: number): string => {
        const end = names.indexOf(0, from);
        const bytes = names.subarray(from, end < 0 ? names.length : end);
        return EAST_ASIAN.has(charset) ? decodeBytes(bytes, charset).text : decodeText(bytes, codepage);
      };
      name = text(0);
      if (other && other < names.length) alternative = text(other);
    }
    fonts.push({
      name, charset,
      info: {
        ...(alternative && { alternative }), ...(/[1-9A-F]/.test(panose) && { panose }), charset: hex([charset]),
        family: FAMILIES[(id >> 4) & 7] ?? 'auto', pitch: PITCHES[id & 3] ?? 'default', ...(extra && { extra }),
      },
    });
  }
  return fonts;
}

export function writeFonts(names: readonly string[], fonts: Readonly<Record<string, FontInfo>>): Uint8Array {
  const to = new Bytes();
  to.u16(names.length, 0);
  for (const name of names) {
    const { alternative = '', panose, charset, family = 'auto', pitch = 'default', extra = '' } = entryOf(fonts, name) ?? {};
    const entry = new Bytes(), numbers = panose?.match(/[0-9a-f]{2}/gi)?.map((digits) => Number.parseInt(digits, 16)) ?? [];
    const wanted = Number.parseInt(charset ?? '', 16) || 0, set = charset ? (CHARSETS.has(wanted) ? wanted : DEFAULT_CHARSET) : /^(symbol|wingdings|webdings|marlett)/i.test(name) ? SYMBOL_CHARSET : entryOf(fonts, name) ? DEFAULT_CHARSET : 0;
    entry.u8(Math.max(0, PITCHES.indexOf(pitch)) | (extra.includes(NOT_TRUE_TYPE) ? 0 : TRUE_TYPE) | (Math.max(0, FAMILIES.indexOf(family)) << 4));
    entry.u16(400);
    entry.u8(set);
    const short = name.slice(0, 64), other = alternative.slice(0, 32);
    entry.u8(other ? short.length + 1 : 0);
    for (let i = 0; i < 10; i++) entry.u8(numbers[i] ?? 0);
    for (const part of SIGNATURE) entry.u32(Number.parseInt(attributeOf(extra, part), 16) || 0);
    entry.text(`${short}\0${other ? `${other}\0` : ''}`);
    to.u8(entry.length);
    to.bytes(entry.take());
  }
  return to.take();
}

// Those of [MS-DOC] 2.9.29, with the ones of the Macintosh.
const CHARSETS: ReadonlySet<number> = new Set([0, 1, 2, ...Array.from({ length: 13 }, (_, i) => 77 + i), 128, 129, 130, 134, 136, 161, 162, 163, 177, 178, 186, 204, 222, 238, 254, 255]);
const EAST_ASIAN: ReadonlySet<number> = new Set([128, 129, 130, 134, 136]), FIRST_LEAD = 0x80ff;

// Names from older files are not always Unicode yet: each byte is a character of its own.
const wholeName = (name: string, charset: number): string =>
  (EAST_ASIAN.has(charset) && /^[\0-\xff]*[\x81-\xfe][\0-\xff]+$/.test(name) ? decodeBytes(Uint8Array.from(name, (character) => character.charCodeAt(0)), charset).text : name);

// Text of Word 6 and 95 as Unicode. Each character is a byte, in the character set of its font. With `isWide` it is a
// number of two bytes: the code of an East Asian character, or, if the higher byte cannot begin one, a Western one in the lower.
export function fontDecoder(fonts: readonly Font[], isWide: boolean): (text: string, font: number | undefined, ofStyle: string | undefined) => string {
  const byName = new Map(fonts.toReversed().map(({ name, charset }) => [name, charset])), eastAsian = fonts.find(({ charset }) => EAST_ASIAN.has(charset))?.charset;
  const decode = (codes: readonly number[], charset: number): string => decodeBytes(Uint8Array.from(codes), charset).text;
  return (text, font, ofStyle) => {
    const own = (font === undefined ? undefined : fonts[font]?.charset) ?? (ofStyle === undefined ? undefined : byName.get(ofStyle)) ?? 0;
    const codes = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
    if (!isWide) return decode(codes, own);
    const [wide, narrow] = EAST_ASIAN.has(own) ? [own, 0] : [eastAsian ?? own, own];
    return codes.map((code) => (code > FIRST_LEAD ? decode([code >> 8, code & 255], wide) : decode([code & 255], narrow))).join('');
  };
}
