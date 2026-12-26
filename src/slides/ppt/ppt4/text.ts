// The texts of PowerPoint 4, and what the document has for all of them, as the records of PowerPoint 95. The looks of
// characters and paragraphs are the same as there, only in smaller numbers.
import { decodeBytes, SYMBOL } from '../../../core/image/charsets.ts';
import { bytes, concat } from '../../../core/ole/records.ts';
import { O, record, type OldRecord } from '../ppt95/records.ts';
import type { Part, Parts } from './parts.ts';

export interface Font { readonly entry: OldRecord; readonly charset: number }

export interface Texts {
  readonly fonts: readonly Font[];
  color(index: number): Uint8Array;        // what a look says for the number of a color
}

const NONE = new Uint8Array(), MAC = 77;

// ---- fonts ----

const NAME_AT = 18, CHARSET_AT = 13, FACE = 32, SYMBOLS = /^(symbol|wingdings|zapf ?dingbats|monotype sorts)$/i;

function fontOf(name: Uint8Array, charset: number): Font {
  const data = new Uint8Array(60);
  data[23] = charset;
  data.set(name.subarray(0, FACE - 1), 28);
  return { charset, entry: record(O.FontEntry, NONE, [record(O.Font, data)]) };
}

// Those of Windows are described as Windows does it. The Macintosh has only their names, each in a part of its own that begins
// with its length. What is deleted keeps its place, as they go by number.
export const readFonts = (parts: Parts, number: number): readonly Font[] => parts.list(number).map((entry) => {
  if (entry.length >= NAME_AT + FACE) return fontOf(untilZero(entry.data.subarray(NAME_AT, NAME_AT + FACE)), entry.u8(CHARSET_AT));
  const { data } = parts.part(parts.part(entry.u32(0)).u32(0)), name = data.subarray(1, 1 + (data[0] ?? 0));
  return fontOf(name, SYMBOLS.test(decodeBytes(name, MAC).text) ? SYMBOL : MAC);
});

export function untilZero(data: Uint8Array): Uint8Array {
  const end = data.indexOf(0);
  return end < 0 ? data : data.subarray(0, end);
}

// ---- rulers ----

const LEVELS = 5, DEFAULT_TAB_AT = 22;

export const readRulers = (parts: Parts, number: number): readonly OldRecord[] => parts.list(number).map((entry) => {
  const ruler = parts.part(entry.u32(0)), margins = Array.from({ length: LEVELS * 2 }, (_, i) => ruler.i16(i * 2));
  return record(O.RulerEntry, NONE, [record(O.RulerAtom, bytes('i4', ...margins, 0, ruler.u16(DEFAULT_TAB_AT)))]);
});

// ---- looks ----

const CHARACTER = 12, PARAGRAPH = 24, ON_ITS_OWN = 4;

const characterOf = (look: Part, { color }: Texts): Uint8Array =>
  concat([bytes('u4 u4 u2', look.u16(0), look.u16(2), look.u16(4)), color(look.u16(6)), bytes('u2 i2 u2 u4', 0, look.i16(8), 0, 0)]);

// The bullet without a font of its own is in the characters of the system.
const WINDOWS_CHARACTERS = decodeBytes(Uint8Array.from({ length: 256 }, (_, i) => i), 0).text;
const fromMac = (code: number): number => Math.max(0, WINDOWS_CHARACTERS.indexOf(decodeBytes(Uint8Array.of(code), MAC).text));

function paragraphOf(look: Part, { color }: Texts): Uint8Array {
  // Whether there is a bullet, and whether it has a font, a color and a size of its own.
  const flags = [0, 2, 4, 6].reduce((all, bit) => all | (look.bits(0, 1, bit, 2) ? 1 << bit : 0), 0), code = look.u8(2), hasFont = look.bits(0, 1, 2, 2) !== 0;
  return concat([
    bytes('u1 u1', flags, 0), color(look.u16(8)), bytes('u2 u2 u2 u2', look.isMac && !hasFont ? fromMac(code) : code, look.u16(4), 0, look.u16(6)), new Uint8Array(10),
    bytes('u4 u4 i4 i4 i4 u4 u4', look.u16(12) & 255, look.u16(14), look.i16(16), look.i16(18), look.i16(20), 0, 0),
  ]);
}

// ---- styles ----

const STYLES_AT = 12, STYLE = 206, STYLE_HEAD = 6, KINDS = 5;

// One after the other: titles, bodies, notes, one that has no ruler, and other texts, which is their order in later versions too.
export const readStyles = (part: Part, texts: Texts): readonly OldRecord[] => Array.from({ length: Math.min(KINDS, Math.floor((part.length - STYLES_AT) / STYLE)) }, (_, kind) => {
  const style = part.from(STYLES_AT + kind * STYLE, STYLE), paragraphs = STYLE_HEAD + LEVELS * CHARACTER, levels = [0, 1, 2, 3, 4, 4]; // PowerPoint 95 has six
  return record(O.Style, concat([
    bytes('i4', style.i16(0), 0, 0, 0), ...levels.map((level) => characterOf(style.from(STYLE_HEAD + level * CHARACTER, CHARACTER), texts)),
    ...levels.map((level) => paragraphOf(style.from(paragraphs + level * (PARAGRAPH + ON_ITS_OWN), PARAGRAPH), texts)),
  ]));
});

// ---- texts ----

const AT = { ruler: 0, flags: 2, character: 16, paragraph: 28, length: 54, characters: 58 } as const, RUNS = { length: 6, count: 8, first: 12 } as const;
const WRAPS = 4, CHARACTERS = 53, CHARACTER_RUNS = 47, PARAGRAPH_RUNS = 48;

export interface FoundText { readonly text: OldRecord; readonly end: number }

// The text at a place in the part for all the texts of a page, and where the next one begins.
export function textAt(part: Part, at: number, kind: number, texts: Texts): FoundText | undefined {
  const text = part.from(at), length = text.u32(AT.length);
  if (text.length < AT.characters || AT.characters + length > text.length) return undefined;
  let end = AT.characters + length + (length & 1);
  const runs = (type: number, instance: number, look: number, make: (look: Part, texts: Texts) => Uint8Array): OldRecord => {
    const stride = text.u16(end + RUNS.length), first = end + RUNS.first, count = stride > look ? Math.min(text.u32(end + RUNS.count), Math.floor(Math.max(0, text.length - first) / stride)) : 0;
    end = first + count * stride;
    return record(O.Runs, NONE, [record(O.RunData, concat(Array.from({ length: count }, (_, i) => {
      const data = make(text.from(first + i * stride + ON_ITS_OWN, look), texts);
      return concat([bytes('u4', text.u32(first + i * stride), type, 0, data.length, 0), data]);
    })))], instance);
  };
  const characters = record(O.RunData, text.data.subarray(AT.characters, AT.characters + length), [], CHARACTERS);
  const looks = [runs(O.CharacterRun, CHARACTER_RUNS, CHARACTER, characterOf), runs(O.ParagraphRun, PARAGRAPH_RUNS, PARAGRAPH, paragraphOf)];
  return { end: at + end, text: record(O.Text, NONE, [record(O.TextMaster, NONE, [
    record(O.TextAtom, bytes('u4 u4 u1 u1 u2', kind, text.bits(AT.flags, 2, 0, 1) ? 0 : WRAPS, text.bits(AT.flags, 2, 6, 2) << 4, 0, 0)), record(O.RulerNumber, bytes('i4', text.i16(AT.ruler))),
    record(O.TextHolder, NONE, [
      characters, ...looks, record(O.CharacterRun, characterOf(text.from(AT.character, CHARACTER), texts)), record(O.ParagraphRun, paragraphOf(text.from(AT.paragraph, PARAGRAPH), texts)),
    ]),
  ])]) };
}
