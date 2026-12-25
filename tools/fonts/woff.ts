// Font files for the web: WOFF, each table compressed for itself. (WOFF2 would be a fifth smaller, but a program that wants
// the bytes, as for a PDF, needs a decoder that weighs more than that saves.)
import { deflateSync } from 'node:zlib';
import { viewOf } from '../../src/core/fonts/sfnt.ts';

const SIGNATURE = 0x774f4646, HEAD = 44, ENTRY = 20;

// From a TrueType or OpenType file, with other names.
export function toWoff(font: Uint8Array, names: ReadonlyMap<number, string>): Uint8Array {
  const from = viewOf(font), tables = new Map<string, Uint8Array>();
  for (let i = 0, at = 12; i < from.getUint16(4); i++, at += 16) {
    tables.set(String.fromCharCode(...font.subarray(at, at + 4)), font.subarray(from.getUint32(at + 8), from.getUint32(at + 8) + from.getUint32(at + 12)));
  }
  tables.set('name', nameTable(names));
  const parts = [...tables].sort(([a], [b]) => (a < b ? -1 : 1)).map(([tag, data]) => {
    const packed = deflateSync(data, { level: 9, memLevel: 9 });
    return { tag, data, packed: packed.length < data.length ? packed : data };
  });
  const padded = (length: number): number => (length + 3) & ~3;
  const size = parts.reduce((sum, { packed }) => sum + padded(packed.length), HEAD + ENTRY * parts.length);
  const file = new Uint8Array(size), view = viewOf(file);
  view.setUint32(0, SIGNATURE);
  view.setUint32(4, from.getUint32(0));
  view.setUint32(8, size);
  view.setUint16(12, parts.length);
  view.setUint32(16, parts.reduce((sum, { data }) => sum + padded(data.length), 12 + 16 * parts.length));
  view.setUint16(20, 1);                                    // version of the font, for people
  let at = HEAD + ENTRY * parts.length;
  for (const [i, { tag, data, packed }] of parts.entries()) {
    const entry = HEAD + ENTRY * i;
    for (let k = 0; k < 4; k++) file[entry + k] = tag.charCodeAt(k);
    view.setUint32(entry + 4, at);
    view.setUint32(entry + 8, packed.length);
    view.setUint32(entry + 12, data.length);
    view.setUint32(entry + 16, checksum(data, tag));
    file.set(packed, at);
    at += padded(packed.length);
  }
  return file;
}

// The sum of the whole file, in 'head', counts as nothing.
function checksum(data: Uint8Array, tag: string): number {
  const copy = new Uint8Array((data.length + 3) & ~3), view = viewOf(copy);
  copy.set(data);
  if (tag === 'head') view.setUint32(8, 0);
  let sum = 0;
  for (let at = 0; at < copy.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
}

function nameTable(names: ReadonlyMap<number, string>): Uint8Array {
  const entries = [...names].sort(([a], [b]) => a - b), start = 6 + 12 * entries.length;
  const table = new Uint8Array(start + 2 * entries.reduce((sum, [, text]) => sum + text.length, 0)), view = viewOf(table);
  view.setUint16(2, entries.length);
  view.setUint16(4, start);
  let at = start;
  for (const [i, [id, text]] of entries.entries()) {
    [3, 1, 0x409, id, 2 * text.length, at - start].forEach((value, k) => view.setUint16(6 + 12 * i + 2 * k, value));
    for (let k = 0; k < text.length; k++, at += 2) view.setUint16(at, text.charCodeAt(k));
  }
  return table;
}
