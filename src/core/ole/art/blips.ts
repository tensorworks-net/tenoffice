// The pictures of a file with binary drawings. All are listed once for the document (the BLIP store, MS-ODRAW 2.2.20),
// and shapes refer to them by their number in that list, counted from 1. The bytes themselves are in the list, or
// somewhere else in the file, or behind a property of the one shape that shows them.
import type { Media, Warning } from '../../document/document.ts';
import { entryOf, setEntry } from '../../entries.ts';
import { decodeGif } from '../../image/gif.ts';
import { encodePng } from '../../image/png.ts';
import { isBmp } from '../../image/dib-header.ts';
import { readBmp, readDib } from '../../image/dib.ts';
import { sniff } from '../../image/sniff.ts';
import { md5 } from '../../package/crypto/hash.ts';
import { zlib } from '../../package/deflate.ts';
import { Room } from '../../package/room.ts';
import { fromEmu } from '../../units.ts';
import { bytes, concat, findRecord, recordAt, records, writeContainer, writeRecord, type OleRecord } from '../records.ts';

const STORE = 0xf001, ENTRY = 0xf007, ENTRY_HEAD = 36, METAFILE_HEAD = 34, UID = 16;

interface Kind {
  readonly type: string;                   // MIME
  readonly extension: string;
  readonly number: number;                 // MSOBLIPTYPE
  readonly instance: number;               // of the record; 1 more if it has two identifiers
  readonly wrap?: (data: Uint8Array, bounds: DataView) => Uint8Array; // what the file format has in front of the data
  readonly unwrap?: (data: Uint8Array) => Uint8Array;
  readonly metafile?: true;
}

const KINDS: Readonly<Record<number, Kind>> = {
  0xf01a: { type: 'image/x-emf', extension: 'emf', number: 2, instance: 0x3d4, metafile: true },
  0xf01b: { type: 'image/x-wmf', extension: 'wmf', number: 3, instance: 0x216, metafile: true, wrap: withPlaceable, unwrap: withoutPlaceable },
  0xf01c: { type: 'image/x-pict', extension: 'pict', number: 4, instance: 0x542, metafile: true, wrap: (data) => concat([new Uint8Array(512), data]), unwrap: (data) => (isZero(data, 512) ? data.subarray(512) : data) },
  0xf01d: { type: 'image/jpeg', extension: 'jpeg', number: 5, instance: 0x46a },
  0xf01e: { type: 'image/png', extension: 'png', number: 6, instance: 0x6e0 },
  0xf01f: { type: 'image/bmp', extension: 'bmp', number: 7, instance: 0x7a8, wrap: withFileHeader, unwrap: (data) => (isBmp(data) ? data.subarray(14) : data) },
  0xf029: { type: 'image/tiff', extension: 'tiff', number: 17, instance: 0x6e4 },
  0xf02a: { type: 'image/jpeg', extension: 'jpeg', number: 18, instance: 0x46a },
};
const SECOND_UID: ReadonlySet<number> = new Set([0x3d5, 0x217, 0x543, 0x46b, 0x6e3, 0x6e1, 0x7a9, 0x6e5]);

const isZero = (data: Uint8Array, length: number): boolean => data.length > length && data.subarray(0, length).every((byte) => byte === 0);

// ---- reading ----

const SIGNED = 0xffff0000;                 // some numbers have the upper half full of ones; PowerPoint goes by the lower

// Collects the pictures that something refers to. What nothing shows is not kept, as in OOXML.
export class ArtPictures {
  readonly media: Record<string, Media>;                       // the outer document's, if there is one
  readonly #store: readonly OleRecord[];
  readonly #elsewhere: Uint8Array | undefined;
  readonly #warn: ((warning: Warning) => void) | undefined;
  readonly #into: ArtPictures | undefined;
  readonly #ids = new Map<number | string, string | undefined>();
  readonly room: Room;                     // for these and for whatever else is compressed in the file
  #count = 0;

  // `group` is the content of the drawing group (the Dgg container); `elsewhere` the stream that offsets in it lead into.
  // For a document within another, `into` has the media of the outer one, where its own go too. `fileSize` tells how much all
  // of the pictures may come to.
  constructor(group?: OleRecord, elsewhere?: Uint8Array, warn?: (warning: Warning) => void, into?: ArtPictures, fileSize?: number) {
    const store = group && (group.type === STORE ? group : findRecord(records(group), STORE));
    this.#store = store ? records(store) : [];
    this.#elsewhere = elsewhere;
    this.#warn = warn;
    this.#into = into;
    this.media = into?.media ?? {};
    this.room = into?.room ?? new Room(fileSize);
  }

  // The id in the document's media of what a property (pib, fillBlip…) refers to: by its number, or with its data.
  id(picture: number | Uint8Array | undefined): string | undefined {
    if (picture === undefined || picture === 0) return undefined;
    if (typeof picture !== 'number') {
      const record = recordAt(picture, 0);
      return record && this.add(record);
    }
    if (!this.#ids.has(picture)) {
      const entry = this.#store[(picture >= SIGNED ? picture - SIGNED : picture) - 1], blip = entry && blipOf(entry, this.#elsewhere), id = blip && this.add(blip);
      if (id === undefined && entry) this.#warn?.({ message: `Picture ${picture} could not be read` });
      this.#ids.set(picture, id);
    }
    return this.#ids.get(picture);
  }

  // A picture's own record, or an entry of the store with the picture in it.
  add(record: OleRecord): string | undefined {
    const blip = record.type === ENTRY ? blipOf(record, this.#elsewhere) : record;
    if (!blip) return undefined;
    const uid = Array.from(blip.data.subarray(0, UID), (byte) => byte.toString(16).padStart(2, '0')).join('') + blip.data.length;
    const known = this.#ids.get(uid);
    if (known !== undefined) return known;
    const medium = readBlip(blip, this.room);
    if (!medium) return undefined;
    const id = this.put(medium);
    this.#ids.set(uid, id);
    return id;
  }

  // Any other medium that is part of the document.
  put(medium: Media, name = 'image'): string {
    if (this.#into) return this.#into.put(medium, name);
    this.room.take(medium.data.length);
    const extension = EXTENSIONS.get(medium.type) ?? /^\w+\/(?:x-)?(\w{1,5})$/.exec(medium.type)?.[1] ?? 'bin';
    const id = `${name}${++this.#count}.${extension}`;
    setEntry(this.media, id, medium);
    return id;
  }
}

const EXTENSIONS: ReadonlyMap<string, string> = new Map([...Object.values(KINDS).map(({ type, extension }): [string, string] => [type, extension]), ['application/x-fontdata', 'fntdata'], ['image/svg+xml', 'svg']]);

function blipOf(entry: OleRecord, elsewhere: Uint8Array | undefined): OleRecord | undefined {
  if (entry.type !== ENTRY) return KINDS[entry.type] && entry; // some writers leave the entry out
  if (entry.data.length < ENTRY_HEAD) return undefined;
  const inside = recordAt(entry.data, ENTRY_HEAD + entry.data[33]!);
  if (inside && KINDS[inside.type]) return inside;
  const offset = new DataView(entry.data.buffer, entry.data.byteOffset).getUint32(28, true);
  const found = elsewhere && recordAt(elsewhere, offset);
  return found && KINDS[found.type] ? found : undefined;
}

// What is written of a picture that was read from such a file and not changed since. To pack it once more and to calculate its
// identifier would take most of the time of saving.
interface Stored { readonly uid: Uint8Array; readonly record?: { readonly type: number; readonly instance: number; readonly data: Uint8Array } }
const STORED = new WeakMap<Uint8Array, Stored>();

function readBlip({ type, instance, data }: OleRecord, room: Room): Media | undefined {
  const kind = KINDS[type];
  if (!kind) return undefined;
  const start = SECOND_UID.has(instance) ? 2 * UID : UID;
  let content: Uint8Array, packed = 0;
  if (kind.metafile) {
    if (data.length < start + METAFILE_HEAD) return undefined;
    const head = new DataView(data.buffer, data.byteOffset + start, METAFILE_HEAD);
    content = data.subarray(start + METAFILE_HEAD, start + METAFILE_HEAD + (head.getUint32(28, true) || data.length));
    try {
      if (data[start + 32] === 0) {
        packed = content.length;
        content = room.unzlib(content, Math.min(head.getUint32(0, true), 1 << 28));
      }
      content = kind.wrap?.(content, head) ?? content;
    } catch {
      return undefined;
    }
  } else {
    content = data.subarray(start + 1);
    // The record says what the picture was meant to be; now and then it is something else.
    const found = sniff(content);
    if (found && found.type !== kind.type) return { type: found.type, data: content.slice() };
    try {
      content = kind.wrap?.(content, new DataView(content.buffer, content.byteOffset, content.length)) ?? content;
    } catch {
      return undefined;
    }
  }
  if (!content.length) return undefined;
  const medium = { type: kind.type, data: content.slice() }, uid = data.slice(0, UID);
  if (uid.some(Boolean)) STORED.set(medium.data, { uid, ...(packed && { record: { type, instance, data: data.slice(0, start + METAFILE_HEAD + packed) } }) });
  return medium;
}

// The header that tells how large a WMF file is meant to be, which documents have in their own way.
const PLACEABLE = 0x9ac6cdd7;
function withPlaceable(data: Uint8Array, head: DataView): Uint8Array {
  if (data.length > 4 && new DataView(data.buffer, data.byteOffset).getUint32(0, true) === PLACEABLE) return data;
  const [left, top, right, bottom, width] = [4, 8, 12, 16, 20].map((at) => head.getInt32(at, true)) as [number, number, number, number, number];
  const inches = Math.abs(width) / 914400;
  if (!inches || right === left || bottom === top) return data;
  const most = Math.max(Math.abs(left), Math.abs(top), Math.abs(right), Math.abs(bottom)), shrink = Math.max(1, most / 32767);
  const perInch = Math.max(1, Math.min(65535, Math.round(Math.abs(right - left) / shrink / inches)));
  const header = bytes('u4 u2 i2 i2 i2 i2 u2 u4', PLACEABLE, 0, left / shrink, top / shrink, right / shrink, bottom / shrink, perInch, 0);
  let checksum = 0;
  for (let i = 0; i < 20; i += 2) checksum ^= header[i]! | (header[i + 1]! << 8);
  return concat([header, bytes('u2', checksum), data]);
}

function placeableOf(data: Uint8Array): { readonly bounds: readonly number[]; readonly size: readonly number[] } | undefined {
  if (withoutPlaceable(data) === data) return undefined;
  const view = new DataView(data.buffer, data.byteOffset), bounds = [6, 8, 10, 12].map((at) => view.getInt16(at, true)), [left, top, right, bottom] = bounds as [number, number, number, number];
  const perInch = view.getUint16(14, true) || 1440;
  return left === right || top === bottom ? undefined : { bounds, size: [right - left, bottom - top].map((length) => Math.round((Math.abs(length) / perInch) * 914400)) };
}

function withoutPlaceable(data: Uint8Array): Uint8Array {
  return data.length > 22 && new DataView(data.buffer, data.byteOffset).getUint32(0, true) === PLACEABLE ? data.subarray(22) : data;
}

// A bitmap in memory is a .bmp file without its first 14 bytes, which say where the pixels are.
function withFileHeader(data: Uint8Array): Uint8Array {
  if (isBmp(data)) return data;
  return concat([bytes('u2 u4 u4 u4', 0x4d42, data.length + 14, 0, Math.min(data.length, readDib(data).end) + 14), data]);
}

// The bits of a pattern fill, a picture of 8 × 8 in two colors: 'ff00ff00…', its white pixels, which take the foreground color, as ones.
export function patternBits(medium: Media | undefined): string | undefined {
  if (medium?.type !== 'image/bmp' && medium?.type !== 'image/gif') return undefined; // the latter in VML
  try {
    const picture = medium.type === 'image/gif' ? decodeGif(medium.data) : readBmp(medium.data);
    if (picture.width !== 8 || picture.height !== 8) return undefined;
    const raster = 'decode' in picture ? picture.decode() : picture;
    if (raster instanceof Uint8Array) return undefined;
    const { data } = raster;
    let bits = '';
    for (let y = 0; y < 8; y++) {
      let row = 0;
      for (let x = 0; x < 8; x++) row = row * 2 + (data[(y * 8 + x) * 4]! < 128 ? 0 : 1);
      bits += row.toString(16).padStart(2, '0');
    }
    return bits;
  } catch {
    return undefined;
  }
}

// ---- writing ----

// Numbers the pictures that are written and makes the store of them.
export class ArtPictureStore {
  readonly media: Readonly<Record<string, Media>>; // the document's
  readonly #numbers = new Map<string, number>();
  readonly #ids = new Map<number, string>();
  readonly #entries: { readonly blip: Uint8Array; readonly uid: Uint8Array; readonly number: number; uses: number }[] = [];
  readonly #lost: ((type: string) => void) | undefined;

  // `lost` is told the types of pictures that the format does not have.
  constructor(media: Readonly<Record<string, Media>>, lost?: (type: string) => void) {
    this.media = media;
    this.#lost = lost;
  }

  // The number of a medium, for a property; undefined if the format has no such pictures.
  add(id: string | undefined): number | undefined {
    if (id === undefined) return undefined;
    const known = this.#numbers.get(id);
    if (known !== undefined) {
      this.#entries[known - 1]!.uses++;
      return known;
    }
    const medium = entryOf(this.media, id);
    return medium && this.addMedium(medium, id);
  }

  addMedium(medium: Media, id?: string): number | undefined {
    const written = writeBlip(medium);
    if (!written) {
      this.#lost?.(medium.type);
      return undefined;
    }
    this.#entries.push({ ...written, uses: 1 });
    if (id !== undefined) [this.#numbers.set(id, this.#entries.length), this.#ids.set(this.#entries.length, id)];
    return this.#entries.length;
  }

  // The medium that has this number, for reading again what was written.
  id(number: number): string | undefined { return this.#ids.get(number); }

  get size(): number { return this.#entries.length; }

  // The store's entries with the pictures in them, or, if these go into another stream, with their places from `at` on.
  entries(at?: number): Uint8Array[] {
    let offset = at ?? 0;
    return this.#entries.map(({ blip, uid, number, uses }) => {
      const head = concat([bytes('u1', number, number), uid, bytes('u2 u4 u4 u4 u4', 0xff, blip.length, uses, at === undefined ? 0 : offset, 0)]);
      offset += blip.length;
      return writeRecord(ENTRY, at === undefined ? [head, blip] : head, { instance: number, version: 2 });
    });
  }

  write(at?: number): { readonly store: Uint8Array | undefined; readonly pictures: Uint8Array } {
    const entries = this.entries(at);
    return {
      store: entries.length ? writeContainer(STORE, entries, entries.length) : undefined,
      pictures: at === undefined ? new Uint8Array() : concat(this.#entries.map(({ blip }) => blip)),
    };
  }
}

const TYPES: ReadonlyMap<string, readonly [record: number, Kind]> = new Map(Object.entries(KINDS).map(([record, kind]) => [kind.type, [Number(record), kind] as const]).reverse() as [string, [number, Kind]][]);
const SAME: Readonly<Record<string, string>> = { 'image/emf': 'image/x-emf', 'image/wmf': 'image/x-wmf', 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/x-bmp': 'image/bmp', 'image/pict': 'image/x-pict' };

// Whether the format has pictures of this kind.
export function hasPlace({ type, data }: Media): boolean {
  const found = sniff(data)?.type ?? type;
  return found === 'image/gif' || [found, type].some((one) => TYPES.has(entryOf(SAME, one) ?? one));
}

function writeBlip({ type, data }: Media): { readonly blip: Uint8Array; readonly uid: Uint8Array; readonly number: number } | undefined {
  const stored = STORED.get(data), as = stored?.record && KINDS[stored.record.type];
  if (stored?.record && as?.type === type) return { blip: writeRecord(stored.record.type, stored.record.data, { instance: stored.record.instance }), uid: stored.uid, number: as.number };
  const found = sniff(data);
  if (found?.type === 'image/gif') return pngOfGif(data);
  const actual = found && TYPES.has(entryOf(SAME, found.type) ?? found.type) ? found.type : type;
  const known = TYPES.get(entryOf(SAME, actual) ?? actual);
  if (!known) return undefined;
  const [record, kind] = known, content = kind.unwrap?.(data) ?? data, uid = stored?.uid ?? md5(content);
  if (!kind.metafile) return { blip: writeRecord(record, [uid, bytes('u1', 0xff), content], { instance: kind.instance }), uid, number: kind.number };
  // Its bounds, those that the header taken from it had or else its size, and its size in EMU.
  const width = Math.round(((found?.width || 96) / 96) * 72), height = Math.round(((found?.height || 96) / 96) * 72), packed = zlib(content);
  const { bounds, size } = placeableOf(data) ?? { bounds: [0, 0, width, height], size: [fromEmu(width), fromEmu(height)] };
  const head = concat([bytes('u4', content.length), bytes('i4', ...bounds, ...size), bytes('u4 u1 u1', packed.length, 0, 0xfe)]);
  return { blip: writeRecord(record, [uid, head, packed], { instance: kind.instance }), uid, number: kind.number };
}

// Office has no place for GIF files either, and makes PNG ones of them.
function pngOfGif(data: Uint8Array): ReturnType<typeof writeBlip> {
  try {
    return writeBlip({ type: 'image/png', data: encodePng(decodeGif(data)) });
  } catch {
    return undefined;                      // damaged
  }
}
