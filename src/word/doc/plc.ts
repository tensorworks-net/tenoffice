// The two kinds of list that Word's tables are made of: positions with something said about each stretch between them (PLC),
// and strings that may have something with them (STTB) ([MS-DOC] 2.2.2, 2.2.4).
import { Reader } from '../../core/image/reader.ts';
import { decodeText } from '../../core/package/codepage.ts';

export interface Plc {
  readonly positions: readonly number[];   // one more than there are entries
  readonly entries: readonly Uint8Array[];
}
export const EMPTY_PLC: Plc = { positions: [], entries: [] };

// Damaged ones have positions that go back: those are cut off there.
export function readPlc(data: Uint8Array | undefined, size: number): Plc {
  if (!data || data.length < 8) return EMPTY_PLC;
  const count = Math.floor((data.length - 4) / (4 + size)), reader = new Reader(data), positions: number[] = [];
  for (let i = 0; i <= count; i++) {
    const position = reader.u32();
    if (position < (positions.at(-1) ?? 0)) break;
    positions.push(position);
  }
  const from = (count + 1) * 4, found = Math.max(0, positions.length - 1);
  return { positions, entries: Array.from({ length: found }, (_, i) => data.subarray(from + i * size, from + (i + 1) * size)) };
}

export function writePlc(positions: readonly number[], entries: readonly ArrayLike<number>[] = []): Uint8Array {
  const size = entries[0]?.length ?? 0, data = new Uint8Array(positions.length * 4 + entries.length * size), view = new DataView(data.buffer);
  positions.forEach((position, i) => view.setUint32(i * 4, position, true));
  entries.forEach((entry, i) => data.set(entry, positions.length * 4 + i * size));
  return data;
}

// The last entry of a sorted list that begins at or before a position: -1 if there is none.
export function lastBefore(count: number, position: number, at: (index: number) => number): number {
  let low = -1, high = count - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (at(middle) <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface Strings {
  readonly texts: readonly string[];
  readonly extras: readonly Uint8Array[];
  readonly end: number;                    // where they end in the data
}

// Up to where the data ends. Without the mark for two-byte characters the strings are in a code page.
export function readStrings(data: Uint8Array | undefined, codepage = 1252, hasCount = true): Strings {
  const texts: string[] = [], extras: Uint8Array[] = [];
  if (!data || data.length < 2) return { texts, extras, end: 0 };
  const reader = new Reader(data), isWide = reader.u16() === 0xffff;
  if (!isWide) reader.seek(0);
  try {
    // The oldest say how long all of it is, and nothing about extra data.
    const count = hasCount ? reader.u16() : Infinity, extra = hasCount ? reader.u16() : 0;
    if (!hasCount && !isWide) reader.skip(2);
    while (texts.length < count && reader.left > 0) {
      texts.push(isWide ? decodeText(reader.bytes(reader.u16() * 2), 1200) : decodeText(reader.bytes(reader.u8()), codepage));
      extras.push(reader.bytes(extra));
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return { texts, extras, end: reader.at };
}

// Two-byte characters, a count of two bytes, and the same number of extra bytes with each.
export function writeStrings(texts: readonly string[], extras: readonly ArrayLike<number>[] = []): Uint8Array {
  const size = extras[0]?.length ?? 0, data: number[] = [0xff, 0xff, texts.length & 255, texts.length >> 8, size, 0];
  texts.forEach((text, i) => {
    data.push(text.length & 255, text.length >> 8);
    for (let at = 0; at < text.length; at++) data.push(text.charCodeAt(at) & 255, text.charCodeAt(at) >> 8);
    for (let at = 0; at < size; at++) data.push(extras[i]?.[at] ?? 0);
  });
  return Uint8Array.from(data);
}
