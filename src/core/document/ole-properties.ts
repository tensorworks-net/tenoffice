// Title, author and the like of .doc, .xls and .ppt files: two streams of property sets (MS-OLEPS). A set is a list of
// numbered, typed values. The second stream has two sets: more properties that are known by number, and the custom ones,
// whose names are in a dictionary under the number 0.
//
// `extra` has the time spent editing, in the element OOXML has for it, so that it survives going from one to the other.
import { setEntry } from '../entries.ts';
import type { DocumentProperties } from './document.ts';
import { readGuid, writeGuid } from '../package/cfb.ts';
import { decodeText } from '../package/codepage.ts';
import { child, parseXml, serialize, textContent, xml } from '../package/xml.ts';

export const SUMMARY = '\x05SummaryInformation', DOCUMENT_SUMMARY = '\x05DocumentSummaryInformation';

type TextKey = Exclude<keyof DocumentProperties, 'custom' | 'revision' | 'extra'>;
type Value = string | number | boolean;

const SUMMARY_SET = 'f29f85e0-4ff9-1068-ab91-08002b27b3d9';
const DOCUMENT_SET = 'd5cdd502-2e9c-101b-9397-08002b2cf9ae';
const CUSTOM_SET = 'd5cdd505-2e9c-101b-9397-08002b2cf9ae';

const IN_SUMMARY: Readonly<Record<number, TextKey>> = {
  2: 'title', 3: 'subject', 4: 'author', 5: 'keywords', 6: 'description', 7: 'template', 8: 'lastAuthor',
  11: 'printed', 12: 'created', 13: 'modified', 18: 'application',
};
const IN_DOCUMENT: Readonly<Record<number, TextKey>> = { 2: 'category', 14: 'manager', 15: 'company', 27: 'status', 28: 'language' };
const DATES: ReadonlySet<string> = new Set<TextKey>(['printed', 'created', 'modified']);
const DICTIONARY = 0, CODEPAGE = 1, REVISION = 9, EDIT_TIME = 10, THUMBNAIL = 17, MACRO_SIGNATURE = 24;

const I2 = 2, I4 = 3, R4 = 4, R8 = 5, CURRENCY = 6, DATE = 7, BSTR = 8, BOOL = 11, I1 = 16, UI1 = 17, UI2 = 18, UI4 = 19, I8 = 20, UI8 = 21,
  INT = 22, UINT = 23, LPSTR = 30, LPWSTR = 31, FILETIME = 64, BLOB = 65, CLIPBOARD = 71;
const UTF16 = 1200, UTF8 = 65001;

// ---- reading ----

// The Windows code page recorded by a pre-Unicode application. There may be only one of the two property sets.
export function readOleCodepage(summary: Uint8Array | undefined, documentSummary?: Uint8Array): number | undefined {
  const code = readSets(summary).get(SUMMARY_SET)?.value(CODEPAGE) ?? readSets(documentSummary).get(DOCUMENT_SET)?.value(CODEPAGE);
  return typeof code === 'number' ? code & 0xffff : undefined;
}

// Either stream may be missing. A value that is damaged, or of a type that is not a single value, is left out.
export function readOleProperties(summary: Uint8Array | undefined, documentSummary?: Uint8Array): DocumentProperties {
  const result: { -readonly [K in keyof DocumentProperties]: DocumentProperties[K] } = {};
  const take = (set: PropertySet | undefined, names: Readonly<Record<number, TextKey>>): void => {
    for (const [id, key] of Object.entries(names)) {
      const value = set?.value(Number(id));
      if (typeof value === 'string' && value) result[key] = value;
    }
  };
  const first = readSets(summary).get(SUMMARY_SET), more = readSets(documentSummary);
  take(first, IN_SUMMARY);
  take(more.get(DOCUMENT_SET), IN_DOCUMENT);
  const revision = first?.value(REVISION), minutes = first?.duration(EDIT_TIME);
  if (revision !== undefined && /^\d+$/.test(String(revision))) result.revision = Number(revision);
  if (minutes && minutes < 2 ** 31) result.extra = serialize(xml('ep:Properties', null, xml('ep:TotalTime', null, String(minutes))));

  const named = more.get(CUSTOM_SET), custom: Record<string, Value> = {};
  for (const [id, name] of named?.names() ?? []) {
    const value = name.startsWith('_PID_') ? undefined : named!.value(id); // those are Office's own
    if (value !== undefined) setEntry(custom, name, value);
  }
  return { ...result, ...(Object.keys(custom).length > 0 && { custom }) };
}

// MS-OSHARED 2.3.3.1.2. The clipboard format determines how to read the thumbnail bytes.
interface Thumbnail { readonly format: number; readonly data: Uint8Array }
export const readOleThumbnail = (summary: Uint8Array | undefined): Thumbnail | undefined =>
  readSets(summary).get(SUMMARY_SET)?.thumbnail();

// What signs the macros, which is with the properties of the document though it is none of it (MS-OSHARED, VtDigSig). In OOXML
// the same bytes are a part of their own.
export const readMacroSignature = (documentSummary: Uint8Array | undefined): Uint8Array | undefined =>
  readSets(documentSummary).get(DOCUMENT_SET)?.blob(MACRO_SIGNATURE);

// MS-OSHARED §2.3.3.1.21. PowerPoint 97 can leave the destinations of links here alone.
export function readHyperlinkData(documentSummary: Uint8Array | undefined): Uint8Array | undefined {
  const set = readSets(documentSummary).get(CUSTOM_SET);
  if (set) for (const [id, name] of set.names()) if (name === '_PID_HLINKS') return set.blob(id);
  return undefined;
}

function readSets(data: Uint8Array | undefined): Map<string, PropertySet> {
  const sets = new Map<string, PropertySet>();
  if (!data || data.length < 48) return sets;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = Math.min(view.getUint32(24, true), 2);
  for (let i = 0, at = 28; i < count && at + 20 <= data.length; i++, at += 20) {
    const start = view.getUint32(at + 16, true);
    if (start + 8 <= data.length) sets.set(readGuid(data, at), new PropertySet(data.subarray(start)));
  }
  return sets;
}

// Offsets count from the start of the set. Reading beyond its end is a RangeError from the DataView, which costs the value.
class PropertySet {
  readonly #data: Uint8Array;
  readonly #view: DataView;
  readonly #offsets = new Map<number, number>();
  readonly #codepage: number;

  constructor(data: Uint8Array) {
    this.#data = data;
    this.#view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const count = Math.min(this.#view.getUint32(4, true), (data.length - 8) >> 3);
    for (let i = 0; i < count; i++) this.#offsets.set(this.#view.getUint32(8 + i * 8, true), this.#view.getUint32(12 + i * 8, true));
    const codepage = this.value(CODEPAGE);
    this.#codepage = typeof codepage === 'number' ? codepage & 0xffff : 1252;
  }

  value(id: number): Value | undefined {
    return this.#at(id, (at) => this.#read(this.#view.getUint16(at, true), at + 4));
  }

  // In minutes: a time that says how long, not when.
  duration(id: number): number | undefined {
    return this.#at(id, (at) => (this.#view.getUint16(at, true) === FILETIME ? Math.round(Number(this.#view.getBigUint64(at + 4, true)) / 6e8) : undefined));
  }

  blob(id: number): Uint8Array | undefined {
    return this.#at(id, (at) => {
      const end = at + 8 + this.#view.getUint32(at + 4, true);
      return this.#view.getUint16(at, true) === BLOB && end <= this.#data.length ? this.#data.slice(at + 8, end) : undefined;
    });
  }

  thumbnail(): Thumbnail | undefined {
    return this.#at(THUMBNAIL, (at) => {
      const view = this.#view, length = view.getUint32(at + 4, true), end = at + 8 + length;
      if (view.getUint16(at, true) !== CLIPBOARD || length <= 8 || end > this.#data.length) return undefined;
      const tag = view.getInt32(at + 8, true), format = view.getUint32(at + 12, true);
      if ((tag !== -1 && tag !== -2) || ![3, 14, 0x333].includes(format)) return undefined;
      return { format, data: this.#data.slice(at + 16, end) };
    });
  }

  // The names of custom properties, by their numbers.
  names(): Map<number, string> {
    const names = new Map<number, string>();
    this.#at(DICTIONARY, (start) => {
      let at = start + 4;
      for (let left = this.#view.getUint32(start, true); left > 0; left--) {
        const id = this.#view.getUint32(at, true), length = this.#view.getUint32(at + 4, true);
        const bytes = this.#codepage === UTF16 ? length * 2 : length;
        names.set(id, this.#text(at + 8, bytes, this.#codepage));
        at += 8 + (this.#codepage === UTF16 ? (bytes + 3) & ~3 : bytes);
      }
    });
    return names;
  }

  #at<T>(id: number, read: (at: number) => T): T | undefined {
    const at = this.#offsets.get(id);
    try {
      return at === undefined ? undefined : read(at);
    } catch (error) {
      if (error instanceof RangeError) return undefined;
      throw error;
    }
  }

  #read(type: number, at: number): Value | undefined {
    const view = this.#view;
    switch (type) {
      case I1: return view.getInt8(at);
      case UI1: return view.getUint8(at);
      case I2: return view.getInt16(at, true);
      case UI2: return view.getUint16(at, true);
      case I4: case INT: return view.getInt32(at, true);
      case UI4: case UINT: return view.getUint32(at, true);
      case I8: return Number(view.getBigInt64(at, true));
      case UI8: return Number(view.getBigUint64(at, true));
      case R4: return view.getFloat32(at, true);
      case R8: return view.getFloat64(at, true);
      case CURRENCY: return Number(view.getBigInt64(at, true)) / 10_000;
      case BOOL: return view.getInt16(at, true) !== 0;
      case DATE: return isoDate(view.getFloat64(at, true) * 86_400_000 - 2_209_161_600_000); // days since 1899-12-30
      case FILETIME: return isoDate(Number(view.getBigUint64(at, true) / 10_000n) - 11_644_473_600_000); // since 1601
      case LPSTR: case BSTR: return this.#text(at + 4, view.getUint32(at, true), this.#codepage);
      case LPWSTR: return this.#text(at + 4, view.getUint32(at, true) * 2, UTF16);
      default: return undefined;
    }
  }

  // Up to the first zero: what follows it is left over from something else.
  #text(at: number, length: number, codepage: number): string {
    if (at + length > this.#data.length) throw new RangeError('Text beyond the end');
    const text = decodeText(this.#data.subarray(at, at + length), codepage), end = text.indexOf('\0');
    return end < 0 ? text : text.slice(0, end);
  }
}

// Undefined for the zero that stands for never.
function isoDate(milliseconds: number): string | undefined {
  if (!(milliseconds > -11_644_473_600_000) || milliseconds > 253_402_300_799_999) return undefined; // 1601 to 9999
  return new Date(milliseconds).toISOString().replace('.000Z', 'Z');
}

// ---- writing ----

// The two streams with their names, as `writeCfb` takes them.
export function writeOleProperties(properties: DocumentProperties, macroSignature?: Uint8Array): [name: string, data: Uint8Array<ArrayBuffer>][] {
  const known = (names: Readonly<Record<number, TextKey>>): Property[] => Object.entries(names).flatMap(([id, key]): Property[] => {
    const text = properties[key], value = text && (DATES.has(key) ? fileTime(text) : typed(LPSTR, text));
    return value ? [[Number(id), value]] : [];
  });
  const minutes = Number(textContent(child(parseXml(`<extra>${properties.extra ?? ''}</extra>`), 'ep:Properties', 'ep:TotalTime')));
  const summary = known(IN_SUMMARY);
  if (properties.revision !== undefined) summary.push([REVISION, typed(LPSTR, String(properties.revision))]);
  if (minutes > 0) summary.push([EDIT_TIME, bytes(12, (view) => { view.setUint32(0, FILETIME, true); view.setBigUint64(4, BigInt(Math.round(minutes)) * 600_000_000n, true); })]);

  const more = known(IN_DOCUMENT);
  if (macroSignature) more.push([MACRO_SIGNATURE, blob(macroSignature)]);

  const custom = Object.entries(properties.custom ?? {});
  const named: Property[] = custom.map(([, value], i) => [i + 2, writeValue(value)]);
  if (custom.length) named.unshift([DICTIONARY, dictionary(custom.map(([name]) => name))]);
  return [
    [SUMMARY, writeSets([[SUMMARY_SET, summary]])],
    [DOCUMENT_SUMMARY, writeSets([[DOCUMENT_SET, more], ...(custom.length ? [[CUSTOM_SET, named] as const] : [])])],
  ];
}

type Property = readonly [id: number, value: Uint8Array];

function bytes(length: number, fill: (view: DataView) => void): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  fill(new DataView(out.buffer));
  return out;
}

function blob(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = bytes(8 + data.length, (view) => { view.setUint32(0, BLOB, true); view.setUint32(4, data.length, true); });
  out.set(data, 8);
  return out;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(`${text}\0`);

function typed(type: typeof LPSTR, text: string): Uint8Array<ArrayBuffer> {
  const encoded = encode(text), out = bytes(8 + encoded.length, (view) => { view.setUint32(0, type, true); view.setUint32(4, encoded.length, true); });
  out.set(encoded, 8);
  return out;
}

function fileTime(text: string): Uint8Array<ArrayBuffer> | undefined {
  const time = Date.parse(text) + 11_644_473_600_000;
  return time > 0 ? bytes(12, (view) => { view.setUint32(0, FILETIME, true); view.setBigUint64(4, BigInt(time) * 10_000n, true); }) : undefined;
}

const DATE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;

function writeValue(value: Value): Uint8Array<ArrayBuffer> {
  if (typeof value === 'string') return (DATE_TIME.test(value) ? fileTime(value) : undefined) ?? typed(LPSTR, value);
  if (typeof value === 'boolean') return bytes(8, (view) => { view.setUint32(0, BOOL, true); view.setInt16(4, value ? -1 : 0, true); });
  if (Number.isInteger(value) && Math.abs(value) < 2 ** 31) return bytes(8, (view) => { view.setUint32(0, I4, true); view.setInt32(4, value, true); });
  return bytes(12, (view) => { view.setUint32(0, R8, true); view.setFloat64(4, value, true); });
}

function dictionary(names: readonly string[]): Uint8Array {
  const entries = names.map(encode);
  const out = new Uint8Array(4 + entries.reduce((sum, { length }) => sum + 8 + length, 0)), view = new DataView(out.buffer);
  view.setUint32(0, names.length, true);
  let at = 4;
  entries.forEach((entry, i) => {
    view.setUint32(at, i + 2, true);
    view.setUint32(at + 4, entry.length, true);
    out.set(entry, at + 8);
    at += 8 + entry.length;
  });
  return out;
}

function writeSets(sets: readonly (readonly [id: string, properties: readonly Property[]])[]): Uint8Array<ArrayBuffer> {
  const HEADER = 28, ID = 20;
  const written = sets.map(([, properties]) => writeSet(properties));
  const out = new Uint8Array(HEADER + sets.length * ID + written.reduce((sum, { length }) => sum + length, 0)), view = new DataView(out.buffer);
  view.setUint16(0, 0xfffe, true);
  view.setUint32(4, 0x00020006, true); // Windows, some version of it
  view.setUint32(24, sets.length, true);
  let at = HEADER + sets.length * ID;
  sets.forEach(([id], i) => {
    out.set(writeGuid(id), HEADER + i * ID);
    view.setUint32(HEADER + i * ID + 16, at, true);
    out.set(written[i]!, at);
    at += written[i]!.length;
  });
  return out;
}

function writeSet(properties: readonly Property[]): Uint8Array {
  const all: Property[] = [[CODEPAGE, bytes(8, (view) => { view.setUint32(0, I2, true); view.setUint16(4, UTF8, true); })], ...properties];
  all.sort(([a], [b]) => a - b);
  const padded = (length: number): number => (length + 3) & ~3;
  const start = 8 + all.length * 8;
  const out = new Uint8Array(start + all.reduce((sum, [, { length }]) => sum + padded(length), 0)), view = new DataView(out.buffer);
  view.setUint32(0, out.length, true);
  view.setUint32(4, all.length, true);
  let at = start;
  all.forEach(([id, value], i) => {
    view.setUint32(8 + i * 8, id, true);
    view.setUint32(12 + i * 8, at, true);
    out.set(value, at);
    at += padded(value.length);
  });
  return out;
}
