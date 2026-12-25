// Records: what the drawings of the binary Office formats (MS-ODRAW) and all of a .ppt (MS-PPT) are made of. Each has
// an eight-byte header (a version, an instance, a type, a length) and then its data, which for a container is more records.
import { bytes, concat, utf16 } from '../package/bytes.ts';

export { bytes, concat, utf16 };

export interface OleRecord {
  readonly type: number;
  readonly instance: number;               // 12 bits, whose meaning depends on the type
  readonly version: number;                // 4 bits; 15 for containers
  readonly data: Uint8Array;
  readonly at: number;                     // where its header is, counted from the start of the outermost data
}

const HEADER = 8, CONTAINER = 15;

export const isContainer = (record: OleRecord): boolean => record.version === CONTAINER;

// The record at an offset, or undefined at the end. One that says it is longer than what is left has what is left.
export function recordAt(data: Uint8Array, at: number, base = 0): OleRecord | undefined {
  if (at < 0 || at + HEADER > data.length) return undefined;
  const first = data[at]! | (data[at + 1]! << 8);
  const length = (data[at + 4]! | (data[at + 5]! << 8) | (data[at + 6]! << 16) | (data[at + 7]! << 24)) >>> 0;
  return {
    type: data[at + 2]! | (data[at + 3]! << 8), instance: first >> 4, version: first & 15, at: base + at,
    data: data.subarray(at + HEADER, Math.min(data.length, at + HEADER + length)),
  };
}

// The records that follow each other in some data, or in a container.
export function records(of: Uint8Array | OleRecord): OleRecord[] {
  const [data, base] = of instanceof Uint8Array ? [of, 0] : [of.data, of.at + HEADER];
  const found: OleRecord[] = [];
  for (let at = 0; ;) {
    const record = recordAt(data, at, base);
    if (!record) return found;
    found.push(record);
    at += HEADER + record.data.length;
  }
}

export const findRecord = (list: readonly OleRecord[], type: number, instance?: number): OleRecord | undefined =>
  list.find((record) => record.type === type && (instance === undefined || record.instance === instance));

// ---- writing ----

export interface RecordHead { readonly instance?: number; readonly version?: number }

export function writeRecord(type: number, content: Uint8Array | readonly Uint8Array[], { instance = 0, version = 0 }: RecordHead = {}): Uint8Array<ArrayBuffer> {
  const parts = content instanceof Uint8Array ? [content] : content;
  const header = new Uint8Array(HEADER), view = new DataView(header.buffer);
  view.setUint16(0, version | (instance << 4), true);
  view.setUint16(2, type, true);
  view.setUint32(4, parts.reduce((sum, { length }) => sum + length, 0), true);
  return concat([header, ...parts]);
}

export const writeContainer = (type: number, content: readonly (Uint8Array | undefined | false)[], instance = 0): Uint8Array<ArrayBuffer> =>
  writeRecord(type, content.filter((part): part is Uint8Array => part instanceof Uint8Array), { instance, version: CONTAINER });

// Text in UTF-16, up to the first zero if there is one.
export function readUtf16(data: Uint8Array): string {
  const text = new TextDecoder('utf-16le', { ignoreBOM: true }).decode(data.subarray(0, data.length & ~1)), end = text.indexOf('\0');
  return end < 0 ? text : text.slice(0, end);
}
