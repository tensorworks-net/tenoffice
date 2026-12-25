// Text in records. Excel 97 writes characters in two bytes each, or in one if all of them are of Latin-1, and a byte in
// front says which; before that text is in the code page of the workbook.
import { decodeText } from '../../core/package/codepage.ts';
import type { Reader, Writer } from '../biff/bytes.ts';
import { isLatin } from '../biff/formula/write.ts';
import { readPhonetics, type Phonetics } from '../biff/phonetics.ts';

const WIDE = 1, PHONETIC = 4, RICH = 8;

// So many characters, after the byte with the flags. Where the record ends and goes on in the next, text goes on with
// flags of its own.
export function readCharacters(reader: Reader, count: number, flags: number): string {
  let text = '', wide = (flags & WIDE) !== 0;
  for (;;) {
    const stop = reader.nextBreak, room = stop - reader.at, most = wide ? room >> 1 : room;
    if (count <= most || stop === reader.end) return text + (wide ? reader.utf16(count) : reader.latin(count));
    text += wide ? reader.utf16(most) : reader.latin(most);
    count -= most;
    reader.skip(stop - reader.at);
    wide = (reader.u8() & WIDE) !== 0;
  }
}

export interface RichString {
  readonly text: string;
  readonly runs?: readonly (readonly [at: number, font: number])[];
  readonly phonetics?: Phonetics;
}

// A string of the table: XLUnicodeRichExtendedString.
export function readRichString(reader: Reader): RichString {
  const count = reader.u16(), flags = reader.u8();
  const runCount = flags & RICH ? reader.u16() : 0, phonetic = flags & PHONETIC ? reader.i32() : 0;
  const text = readCharacters(reader, count, flags);
  const runs = runCount ? readRuns(reader, runCount) : undefined;
  if (phonetic <= 0) return runs ? { text, runs } : { text };
  const next = Math.min(reader.at + phonetic, reader.end), phonetics = phonetic > 14 ? readPhonetics(reader) : undefined;
  reader.skip(next - reader.at);
  return { text, ...(runs && { runs }), ...(phonetics?.text && { phonetics }) };
}

export function readRuns(reader: Reader, count: number): (readonly [at: number, font: number])[] {
  const runs: (readonly [number, number])[] = [];
  for (let i = 0; i < count; i++) runs.push([reader.u16(), reader.u16()]);
  return runs;
}

// How a version of the format has its text.
export interface TextFormat {
  short(reader: Reader): string;           // with its length in one byte
  long(reader: Reader): string;            // in two
  characters(reader: Reader, count: number): string;
}

// Some programs leave out the flags of a text that is empty.
const flagged = (reader: Reader, count: number): string => (count || reader.left ? readCharacters(reader, count, reader.u8()) : '');

export const UNICODE: TextFormat = {
  short: (reader) => flagged(reader, reader.u8()),
  long: (reader) => flagged(reader, reader.u16()),
  characters: (reader, count) => (count ? readCharacters(reader, count, reader.u8()) : ''),
};

export const inCodePage = (codepage: number): TextFormat => {
  const characters = (reader: Reader, count: number): string => decodeText(reader.bytes(count), codepage);
  return { short: (reader) => characters(reader, reader.u8()), long: (reader) => characters(reader, reader.u16()), characters };
};

// ---- writing ----

export const writeCharacters = (out: Writer, text: string): Writer => (isLatin(text) ? out.u8(0).latin(text) : out.u8(1).utf16(text));
export const writeShort = (out: Writer, text: string): Writer => writeCharacters(out.u8(Math.min(text.length, 255)), text.slice(0, 255));
export const writeLong = (out: Writer, text: string): Writer => writeCharacters(out.u16(text.length), text);
