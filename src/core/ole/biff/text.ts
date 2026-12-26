// Text in records. Excel 97 writes characters in two bytes each, or in one if all of them are of Latin-1, and a byte in
// front says which; before that text is in the code page of the workbook.
import { decodeText } from '../../package/codepage.ts';
import { richOf } from '../../text/lines.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { run, type Inline, type RichText } from '../../text/text.ts';
import type { Reader, Writer } from './bytes.ts';

export type Biff = 2 | 3 | 4 | 5 | 8;      // Excel 2 to 4 have a format each, 5 and 95 share one, as do 97 to 2003 and later

const WIDE = 1;

// So many characters, after the byte with the flags. Where the record ends and goes on in the next, text goes on with
// flags of its own, also if it only begins there.
export function readCharacters(reader: Reader, count: number, flags: number): string {
  let text = '', wide = ((count && reader.isAtBreak ? reader.u8() : flags) & WIDE) !== 0;
  for (;;) {
    const stop = reader.nextBreak, room = stop - reader.at, most = wide ? room >> 1 : room;
    if (count <= most || stop === reader.end) return text + (wide ? reader.utf16(count) : reader.latin(count));
    text += wide ? reader.utf16(most) : reader.latin(most);
    count -= most;
    reader.skip(stop - reader.at);
    wide = (reader.u8() & WIDE) !== 0;
  }
}

export function readRuns(reader: Reader, count: number): (readonly [at: number, font: number])[] {
  const runs: (readonly [number, number])[] = [];
  for (let i = 0; i < count; i++) runs.push([reader.u16(), reader.u16()]);
  return runs;
}

// Text whose parts have a font each, by its number, as their properties.
export function textWithFonts(
  text: string, runs: readonly (readonly [at: number, font: number])[], font: (index: number) => CharacterProps | undefined,
): RichText {
  const parts: Inline[] = [], first = runs[0]?.[0] ?? text.length;
  if (first > 0) parts.push(run(text.slice(0, first)));
  runs.forEach(([at, index], i) => {
    const part = text.slice(at, runs[i + 1]?.[0]);
    if (part) parts.push(run(part, font(index) ?? {}));
  });
  return richOf(parts);
}

// How a version of the format has its text.
export interface TextFormat {
  short(reader: Reader): string;           // with its length in one byte
  long(reader: Reader): string;            // in two
  characters(reader: Reader, count: number): string;
}

// Some programs leave out the flags of a text that is empty.
const flagged = (reader: Reader, count: number): string =>
  (count || reader.left ? readCharacters(reader, count, reader.u8()) : '');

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

export const isLatin = (text: string): boolean => !/[^\0-\xff]/.test(text);
export const writeCharacters = (out: Writer, text: string): Writer =>
  (isLatin(text) ? out.u8(0).latin(text) : out.u8(1).utf16(text));
export const writeShort = (out: Writer, text: string): Writer =>
  writeCharacters(out.u8(Math.min(text.length, 255)), text.slice(0, 255));
export const writeLong = (out: Writer, text: string): Writer => writeCharacters(out.u16(text.length), text);
