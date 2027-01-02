// Zip archives (PKWARE's APPNOTE.TXT), the container of OOXML and OpenDocument files. Reading only looks at the
// directory; an entry is inflated when it is asked for, so opening a large file costs what is used of it.
//
// Real files have junk before or after the archive, sizes and checksums that are wrong, and directories that are
// missing. What can be read regardless is read: checksums are not even looked at.
import type { ReadOptions } from '../document/document.ts';
import { DamagedError, TooLarge } from '../error.ts';
import { crc32 } from './checksum.ts';
import { deflate, Deflater, type Effort } from './deflate.ts';
import { BEST_RATIO, ExcessError, InflateError, Inflater, mostFrom } from './inflate.ts';
import { Repeats } from './room.ts';

export interface ZipEntry {
  readonly name: string;
  readonly size: number; // what the archive says
  read(): Uint8Array<ArrayBuffer>;
  pieces?(): Iterable<Uint8Array>; // the same one after the other, each good until the next
}

export class ZipError extends DamagedError {
  override name = 'ZipError';
}

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50;
const STORED = 0, DEFLATED = 8;
const ENCRYPTED = 1, SIZES_FOLLOW = 8, UTF8 = 0x800;             // flags
const LOCAL_LENGTH = 30, CENTRAL_LENGTH = 46, END_LENGTH = 22;   // of the headers, without names and the like
const FULL16 = 0xffff, FULL32 = 0xffffffff;                      // the number is in a zip64 field

export const isZip = (data: Uint8Array): boolean =>
  data[0] === 0x50 && data[1] === 0x4b && (data[2] === 3 || data[2] === 5 || data[2] === 7);

// ---- reading ----

interface Archive {
  readonly data: Uint8Array;
  readonly view: DataView;
  room: number;                            // what its entries may still come to, each counted once: they may lie over each other
  readonly repeats: Repeats;
  stored: number;                          // and those that are not compressed, which cannot be more than the archive if each has its own place
  readonly options: Pick<ReadOptions, 'onTooLarge'> | undefined;
  isTold: boolean;
}


// The entries by name, in the order of the archive's directory. A later entry replaces an earlier one of its name.
// `options` are those with which a document is read from it: one that goes on without what is too much would be saved without it.
export function readZip(data: Uint8Array, options?: Pick<ReadOptions, 'onTooLarge'>): Map<string, ZipEntry> {
  const archive: Archive = { data, view: new DataView(data.buffer, data.byteOffset, data.byteLength), room: mostFrom(data.length), stored: 4 * data.length, repeats: new Repeats(), options, isTold: false };
  const entries = readDirectory(archive) ?? readLocalHeaders(archive);
  if (!entries) throw new ZipError('Not a zip archive, or one that is damaged');
  return entries;
}

const signature = (view: DataView, at: number): number => (at >= 0 && at + 4 <= view.byteLength ? view.getUint32(at, true) : 0);
const uint64 = (view: DataView, at: number): number => (at + 8 <= view.byteLength ? Number(view.getBigUint64(at, true)) : 0);
const nameAt = (data: Uint8Array, at: number, length: number): string =>
  new TextDecoder().decode(data.subarray(at, at + length)).replaceAll('\\', '/');

// Where the directory is, and how far everything is from where the archive says, because of what was put before it.
function findDirectory(view: DataView): { at: number; shift: number } | undefined {
  let end = view.byteLength - END_LENGTH;
  const lowest = Math.max(0, end - FULL16); // the archive's comment may follow
  while (end >= lowest && signature(view, end) !== END) end--;
  if (end < lowest) return undefined;
  let size = view.getUint32(end + 12, true), offset = view.getUint32(end + 16, true);
  if (signature(view, end - 20) === LOCATOR64) {
    const said = uint64(view, end - 12);
    const end64 = signature(view, said) === END64 ? said : end - 20 - 56;
    if (signature(view, end64) === END64) {
      size = uint64(view, end64 + 40);
      offset = uint64(view, end64 + 48);
      end = end64;
    }
  }
  if (signature(view, offset) === CENTRAL || offset === end) return { at: offset, shift: 0 };
  const at = end - size;
  return signature(view, at) === CENTRAL && signature(view, 0) !== LOCAL ? { at, shift: at - offset } : undefined;
}

function readDirectory(archive: Archive): Map<string, ZipEntry> | undefined {
  const { data, view } = archive, directory = findDirectory(view);
  if (!directory) return undefined;
  const entries = new Map<string, ZipEntry>();
  let { at } = directory;
  while (at + CENTRAL_LENGTH <= data.length && signature(view, at) === CENTRAL) {
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true), crc = view.getUint32(at + 16, true);
    let packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true), offset = view.getUint32(at + 42, true);
    const nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true);
    const name = nameAt(data, at + CENTRAL_LENGTH, nameLength);

    at += CENTRAL_LENGTH + nameLength;
    for (let extra = at; extra + 4 <= Math.min(at + extraLength, data.length); extra += 4 + view.getUint16(extra + 2, true)) {
      if (view.getUint16(extra, true) !== 1) continue;
      // Zip64: the values that did not fit, in this order.
      let field = extra + 4;
      if (size === FULL32) { size = uint64(view, field); field += 8; }
      if (packed === FULL32) { packed = uint64(view, field); field += 8; }
      if (offset === FULL32) offset = uint64(view, field);
    }
    at += extraLength + commentLength;
    offset += directory.shift;
    // Of two with one name the first counts, as it does for Office.
    if (!name.endsWith('/') && !entries.has(name)) entries.set(name, { name, size, ...reading(archive, { name, flags, method, offset, packed, size, crc }) });
  }
  const whole = [END, END64].includes(signature(view, at));
  return whole ? entries : undefined;
}

interface Header {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly offset: number;
  readonly packed: number;
  readonly size: number;
  readonly crc: number;
}

function reading(archive: Archive, header: Header): Pick<Required<ZipEntry>, 'read' | 'pieces'> {
  let counted = 0, stored = header.method === STORED ? header.packed : 0, isAgain = false;
  const place = (): void => {
    archive.stored -= stored;
    if (archive.stored < 0) throw unreadable(archive, header, new ExcessError('In the place of others'));
    stored = 0;
    // What is too much by its own account, and may well be, is not even begun: read in pieces it would come to its end late.
    if (header.method === DEFLATED && header.size > archive.room + counted && header.size <= header.packed * BEST_RATIO) {
      archive.room = 0;
      throw unreadable(archive, header, new ExcessError('By its own account'));
    }
  };
  const repeat = (length: number): void => {
    try { archive.repeats.count(length, isAgain); } catch (error) { throw error instanceof ExcessError ? unreadable(archive, header, error) : error; }
  };
  const count = (length: number): void => {
    archive.room -= Math.max(0, length - counted);
    counted = Math.max(length, counted);
  };
  return {
    read() {
      place();
      const result = readEntry(archive, header, archive.room + counted);
      count(result.length);
      repeat(result.length);
      isAgain = true;
      return result;
    },
    *pieces() {
      place();
      let given = 0;
      try {
        for (const piece of readPieces(archive, header, archive.room + counted)) {
          count(given += piece.length);
          repeat(piece.length);
          yield piece;
        }
      } finally { isAgain = true; }
    },
  };
}

// What went wrong with an entry. The work it took counts, too, or an archive could have damaged entries without end; and
// once one is too much there is no room left for any other.
function failure(archive: Archive, inflater: Inflater, error: unknown): InflateError {
  if (!(error instanceof InflateError)) throw error;
  archive.room = error instanceof ExcessError ? 0 : Math.max(0, archive.room - inflater.length);
  return error;
}

function unreadable(archive: Archive, { name }: Header, cause: InflateError | undefined): Error {
  if (!(cause instanceof ExcessError)) return new ZipError(`${name} is damaged`, { cause });
  const message = `${name} is too large, or all of the file is`;
  if (archive.options && !archive.options.onTooLarge) return new TooLarge(message, { cause });
  if (!archive.isTold) archive.options?.onTooLarge?.();
  archive.isTold = true;
  return new ZipError(message, { cause });
}

// Where the bytes of an entry begin in the archive.
function startOf({ data, view }: Archive, { name, flags, method, offset }: Header): number {
  if (signature(view, offset) !== LOCAL || offset + LOCAL_LENGTH > data.length) throw new ZipError(`${name} is damaged`);
  if (flags & ENCRYPTED) throw new ZipError(`${name} is encrypted`);
  if (method !== STORED && method !== DEFLATED) throw new ZipError(`${name} is compressed in a way that is not supported (${method})`);
  return offset + LOCAL_LENGTH + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
}

// The compressed data says itself where it ends, should the directory be wrong. So there are two tries, with what the
// directory says and with all that follows.
function inflaters(data: Uint8Array, start: number, { packed, size }: Header, most: number): Inflater[] {
  const all = new Inflater(data.subarray(start), 0, undefined, most);
  return packed ? [new Inflater(data.subarray(start, start + packed), 0, size, most), all] : [all];
}

function readEntry(archive: Archive, header: Header, most: number): Uint8Array<ArrayBuffer> {
  const { data } = archive, start = startOf(archive, header);
  if (header.method === STORED) {
    if (header.packed > most) throw unreadable(archive, header, new ExcessError('Not compressed'));
    return new Uint8Array(data.subarray(start, start + header.packed));
  }
  let cause: InflateError | undefined;
  for (const inflater of inflaters(data, start, header, most)) {
    try {
      const result = inflater.run();
      if (inflater.isEnded) compressed.set(result, { crc: header.crc, body: data.slice(start, start + inflater.at) });
      return result;
    } catch (error) { cause ??= failure(archive, inflater, error); }
    if (cause instanceof ExcessError) break;
  }
  throw unreadable(archive, header, cause);
}

function* readPieces(archive: Archive, header: Header, most: number): Generator<Uint8Array> {
  const { data } = archive, start = startOf(archive, header);
  if (header.method === STORED) {
    yield data.subarray(start, start + header.packed);
    return;
  }
  let cause: InflateError | undefined, given = 0;
  for (const inflater of inflaters(data, start, header, most)) {
    let known = given;                     // what the first try has given out already
    try {
      for (const piece of inflater.pieces()) {
        const rest = piece.subarray(Math.min(known, piece.length));
        known -= piece.length - rest.length;
        given += rest.length;
        if (rest.length) yield rest;
      }
      return;
    } catch (error) { cause ??= failure(archive, inflater, error); }
    if (cause instanceof ExcessError) break;
  }
  throw unreadable(archive, header, cause);
}

// To find out that an entry is damaged may mean to go through all that follows, which a file must not ask for too often.
const MOST_DAMAGED = 100;

// An archive that was cut short has no directory. Every entry has a header of its own though: go from one to the next,
// and take those that are whole.
function readLocalHeaders(archive: Archive): Map<string, ZipEntry> | undefined {
  const { data, view } = archive, entries = new Map<string, ZipEntry>();
  let offset = nextLocal(data, view, 0), damaged = 0;
  while (offset + LOCAL_LENGTH <= data.length && damaged < MOST_DAMAGED) {
    const flags = view.getUint16(offset + 6, true), method = view.getUint16(offset + 8, true);
    let packed = view.getUint32(offset + 18, true);
    const size = view.getUint32(offset + 22, true), nameLength = view.getUint16(offset + 26, true);
    const name = nameAt(data, offset + LOCAL_LENGTH, nameLength);
    const start = offset + LOCAL_LENGTH + nameLength + view.getUint16(offset + 28, true);
    if ((flags & SIZES_FOLLOW && !packed) || start + packed > data.length) packed = packedLength(data, view, start, method);
    const whole = start + packed <= data.length && packed !== FULL32;
    if (!whole) damaged++;
    if (whole && name && !name.endsWith('/')) {
      entries.set(name, { name, size, ...reading(archive, { name, flags, method, offset, packed, size, crc: view.getUint32(offset + 14, true) }) });
    }
    offset = nextLocal(data, view, whole ? start + packed : start);
  }
  return entries.size ? entries : undefined;
}

// How long data is whose length was only known, and written down, after it, or is damaged.
function packedLength(data: Uint8Array, view: DataView, start: number, method: number): number {
  if (method === STORED) return nextLocal(data, view, start) - 16 - start; // before the next: signature, checksum, sizes
  try {
    const inflater = new Inflater(data, start);
    inflater.run();
    return inflater.at - start;
  } catch {
    return FULL32;
  }
}

function nextLocal(data: Uint8Array, view: DataView, from: number): number {
  let at = from;
  while (at >= 0 && signature(view, at) !== LOCAL) at = data.indexOf(0x50, at + 1);
  return at < 0 ? data.length : at;
}

// ---- writing ----

export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
  readonly store?: boolean; // kept uncompressed, as OpenDocument's `mimetype` must be. Pictures that are already are too
}

// A file that is compressed already.
export interface PackedFile {
  readonly name: string;
  readonly size: number;                   // of what is in it
  readonly crc: number;
  readonly body: Uint8Array;
}

// Compresses text that comes in pieces, for what is too long to be in memory as a whole. Long texts are left to what the
// browser has for that: it is several times as quick, on a processor of its own, and takes the trouble that we save with
// them. So they are not the same bytes everywhere.
export async function packText(name: string, pieces: Iterable<string>): Promise<PackedFile> {
  const parts = encoded(pieces), first: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let part = parts.next(); !part.done; part = parts.next()) {
    first.push(part.value);
    if ((size += part.value.length) > MUCH) break;
  }
  const all = function* (): Generator<Uint8Array<ArrayBuffer>> {
    for (const data of first.splice(0)) yield data;
    for (const data of parts) { size += data.length; yield data; }
  };
  const native = size > MUCH ? await packNatively(all()) : undefined;
  if (native) return { name, size, ...native };
  const deflater = new Deflater();
  let done = 0, crc = 0;
  for (const data of all()) {
    deflater.add(data, done > MUCH ? 'fast' : 'normal');
    done += data.length;
    crc = crc32(data, crc);
  }
  return { name, size, crc, body: deflater.finish() };
}

// A stencil can have hundreds of medium-sized XML parts. Once a part is in
// memory, even 16 KiB pays for a stream. Keep only a few streams in flight,
// and replace parts in the caller's fresh list to keep directory order.
const NATIVE_FROM = 16 * 1024;
export async function writeZipAside(files: (ZipFile | PackedFile)[]): Promise<Uint8Array<ArrayBuffer>> {
  let next = 0;
  const pack = async (): Promise<void> => {
    while (next < files.length) {
      const i = next++, file = files[i]!;
      if ('data' in file && file.data.length >= NATIVE_FROM) files[i] = await packAside(file);
    }
  };
  const workers: Promise<void>[] = [];
  while (next < files.length && workers.length < 4) workers.push(pack());
  await Promise.all(workers);
  return writeZip(files);
}

// The same for a file that is in memory: a short one is packed when the archive is written.
export async function packAside(file: ZipFile): Promise<ZipFile | PackedFile> {
  const { name, data, store } = file, size = data.length;
  if (store || size < NATIVE_FROM || compressed.has(data) || isCompressed(data)) return file;
  const native = await packNatively(function* () { for (let at = 0; at < size; at += AT_ONCE) yield data.subarray(at, at + AT_ONCE) as Uint8Array<ArrayBuffer>; }());
  if (!native) return file;
  compressed.set(data, native);
  return native.body.length < size ? { name, size, ...native } : file;
}

// Undefined, and nothing taken, where there is no such thing. As gzip, for that comes with the checksum.
async function packNatively(pieces: Iterable<Uint8Array<ArrayBuffer>>): Promise<Pick<PackedFile, 'crc' | 'body'> | undefined> {
  if (typeof CompressionStream === 'undefined' || typeof Response === 'undefined') return undefined;
  const { readable, writable } = new CompressionStream('gzip'), packed = new Response(readable).arrayBuffer(), writer = writable.getWriter();
  for (const data of pieces) await writer.write(data);
  await writer.close();
  const gzip = await packed, end = gzip.byteLength - 8;
  return { crc: new DataView(gzip).getUint32(end, true), body: new Uint8Array(gzip, GZIP_HEADER, end - GZIP_HEADER) };
}
const GZIP_HEADER = 10;                    // bytes: no name, no comment

function* encoded(pieces: Iterable<string>): Generator<Uint8Array<ArrayBuffer>, undefined> {
  const encoder = new TextEncoder();
  let texts: string[] = [], length = 0;
  for (const text of pieces) {
    texts.push(text);
    if ((length += text.length) <= AT_ONCE) continue;
    yield encoder.encode(texts.join(''));
    texts = [];
    length = 0;
  }
  yield encoder.encode(texts.join(''));
  return undefined;
}
const AT_ONCE = 2 ** 19;                   // characters
const MUCH = 2 ** 22;                      // bytes, after which time counts for more than size

// Data in its compressed form, as it was read or was written before. Most of what is in a file are pictures and fonts, which
// stay the same from one time it is saved to the next, and to compress them takes longer than all else.
const compressed = new WeakMap<Uint8Array, { readonly crc: number; readonly body: Uint8Array }>();

function compress(data: Uint8Array, crc: number, effort: Effort | undefined): Uint8Array {
  if (effort) return deflate(data, effort);
  const known = compressed.get(data);
  if (known?.crc === crc) return known.body;                       // or else it was changed since, or its checksum was wrong
  const body = deflate(data);
  compressed.set(data, { crc, body });
  return body;
}

function packed({ name, data, store }: ZipFile, effort: Effort | undefined): PackedFile {
  const size = data.length, crc = crc32(data), deflated = store || !size || isCompressed(data) ? undefined : compress(data, crc, effort);
  return { name, size, crc, body: deflated && deflated.length < size ? deflated : data };
}

// The same files always give the same bytes: entries carry no time of their own.
export function writeZip(files: Iterable<ZipFile | PackedFile>, effort?: Effort): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [], directory: Uint8Array[] = [];
  let at = 0, count = 0;
  const add = (chunk: Uint8Array): void => {
    chunks.push(chunk);
    at += chunk.length;
  };

  for (const file of files) {
    const name = new TextEncoder().encode(file.name), offset = at, { size, crc, body } = 'body' in file ? file : packed(file, effort);
    const large = Math.max(size, body.length, offset) >= FULL32;
    const about: Field[] = [
      [2, large ? 45 : 20], // the version of zip it takes
      [2, name.length === file.name.length ? 0 : UTF8],
      [2, 'data' in file && body === file.data ? STORED : DEFLATED],
      [2, 0], [2, 0x21],    // midnight, the first of January 1980: the least there is
      [4, crc],
      [4, large ? FULL32 : body.length],
      [4, large ? FULL32 : size],
      [2, name.length],
    ];
    const extra = large ? record([2, 1], [2, 24], [8, size], [8, body.length], [8, offset]) : new Uint8Array();
    count++;
    [record([4, LOCAL], ...about, [2, extra.length]), name, extra, body].forEach(add);
    directory.push(record([4, CENTRAL], [2, 45], ...about, [2, extra.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, large ? FULL32 : offset]), name, extra);
  }

  const start = at;
  directory.forEach(add);
  const size = at - start;
  if (count >= FULL16 || at >= FULL32) {
    const end64 = at;
    add(record([4, END64], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, start]));
    add(record([4, LOCATOR64], [4, 0], [8, end64], [4, 1]));
  }
  const entries = Math.min(count, FULL16);
  add(record([4, END], [2, 0], [2, 0], [2, entries], [2, entries], [4, Math.min(size, FULL32)], [4, Math.min(start, FULL32)], [2, 0]));

  const out = new Uint8Array(at);
  at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

type Field = readonly [bytes: 2 | 4 | 8, value: number];

function record(...fields: Field[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [bytes]) => sum + bytes, 0)));
  let at = 0;
  for (const [bytes, value] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else if (bytes === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += bytes;
  }
  return new Uint8Array(view.buffer);
}

// Whether trying to compress it would be a waste of time: PNG, JPEG, GIF, zip, gzip; films and sounds, which are the largest
// things in files: WebM, Ogg, Windows Media, MP3 with a title, and MP4, which has its name behind a number.
const COMPRESSED = new Set([0x89504e47, 0xffd8ffe0, 0xffd8ffe1, 0xffd8ffdb, 0xffd8ffee, 0x47494638, 0x504b0304, 0x1f8b0800, 0x1a45dfa3, 0x4f676753, 0x3026b275, 0x49443303, 0x49443304]);
const FILM = 0x66747970;                   // 'ftyp'
function isCompressed(data: Uint8Array): boolean {
  if (data.length < 8) return false;
  const view = new DataView(data.buffer, data.byteOffset);
  return COMPRESSED.has(view.getUint32(0)) || view.getUint32(4) === FILM;
}
