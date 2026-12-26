// Compound files (MS-CFB): a file system in a file. It is what .doc, .xls and .ppt are, and what an OOXML file is
// wrapped in when it has a password. Storages are the directories, streams the files.
//
// The file is made of sectors. Which one comes after another is in a table with an entry for each, the FAT. Streams
// shorter than 4096 bytes share the sectors of one more stream, the mini stream, in 64-byte pieces that have a table of
// their own. Reading never believes that a chain ends, or that it is as long as the directory says.
import { DamagedError } from '../error.ts';
import { concat } from './bytes.ts';

export interface CfbStream {
  readonly size: number; // what the file says
  read(most?: number): Uint8Array<ArrayBuffer>; // all of it, or only so many bytes from its start
}

export interface CfbStorage {
  readonly clsid?: string; // the class of its application: '00020906-0000-0000-c000-000000000046'
  readonly entries: ReadonlyMap<string, CfbStorage | CfbStream>;
}

export class CfbError extends DamagedError {
  override name = 'CfbError';
}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREE = 0xffffffff, LAST = 0xfffffffe, FAT_SECTOR = 0xfffffffd, DIFAT_SECTOR = 0xfffffffc; // instead of the next sector
const NONE = 0xffffffff;                                       // instead of an entry of the directory
const STORAGE = 1, STREAM = 2, ROOT = 5;
const HEADER_FATS = 109;                                       // so many sectors of the FAT are listed in the header
const ENTRY = 128;                                             // the length of a directory entry
const MINI = 64, MINI_CUTOFF = 4096;

export const isCfb = (data: Uint8Array): boolean => SIGNATURE.every((byte, i) => data[i] === byte);

// ---- finding ----

const isStream = (entry: CfbStorage | CfbStream | undefined): entry is CfbStream => entry !== undefined && 'read' in entry;

// What is at a path such as 'ObjectPool/_1234/CompObj', in which case does not matter.
function find(storage: CfbStorage, path: string): CfbStorage | CfbStream | undefined {
  let found: CfbStorage | CfbStream | undefined = storage;
  for (const name of path.split('/')) {
    if (!found || isStream(found)) return undefined;
    const { entries }: CfbStorage = found, upper = name.toUpperCase();
    found = entries.get(name) ?? [...entries].find(([other]) => other.toUpperCase() === upper)?.[1];
  }
  return found;
}

export function readStream(storage: CfbStorage, path: string, most?: number): Uint8Array<ArrayBuffer> | undefined {
  const found = find(storage, path);
  return isStream(found) ? found.read(most) : undefined;
}

export function findStorage(storage: CfbStorage, path: string): CfbStorage | undefined {
  const found = find(storage, path);
  return isStream(found) ? undefined : found;
}

export const hasStream = (storage: CfbStorage, path: string): boolean => isStream(find(storage, path));

// Whether it is an OOXML file with a password, which `crypto/ooxml.ts` opens.
export const isEncryptedOoxml = (file: CfbStorage): boolean => hasStream(file, 'EncryptedPackage') && hasStream(file, 'EncryptionInfo');

// ---- reading ----

// The root storage. Streams are put together when they are read.
export function readCfb(data: Uint8Array): CfbStorage {
  if (!isCfb(data) || data.length < 512) throw new CfbError('Not a compound file');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const shift = view.getUint16(30, true), miniShift = view.getUint16(32, true);
  if (shift < 7 || shift > 16 || miniShift > shift) throw new CfbError('The header of the compound file is damaged');
  const cutoff = view.getUint32(56, true) || MINI_CUTOFF;
  const sectors = Math.ceil(data.length / (1 << shift)) - 1; // the header takes the place of one
  const sector = (index: number): Uint8Array => data.subarray((index + 1) << shift, (index + 2) << shift);

  const fat = readFat(data, view, shift, sectors);
  const directory = join(chain(fat, view.getUint32(48, true)), sector, 1 << shift);
  if (directory.length < ENTRY) throw new CfbError('The compound file has no directory');
  const entries = new DataView(directory.buffer);

  // The mini stream and its table, when the first small stream is read.
  let mini: { readonly table: Uint32Array; readonly bytes: Uint8Array } | undefined;
  const openMini = (): NonNullable<typeof mini> => {
    const table = join(chain(fat, view.getUint32(60, true)), sector, 1 << shift);
    return { table: numbers(table), bytes: join(chain(fat, entries.getUint32(116, true)), sector, 1 << shift) };
  };

  // Streams have their sectors to themselves. If all say that they are at the same place, a small file stands for gigabytes.
  const given = new Map<number, number>();   // of how many bytes each has been read already
  let room = 4 * data.length + 2 ** 26;
  const counted = (at: number, bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
    const before = given.get(at) ?? 0;
    if (bytes.length > before) { given.set(at, bytes.length); room -= bytes.length - before; }
    if (room < 0) throw new CfbError('The streams of the compound file lie within one another');
    return bytes;
  };

  const streamAt = (at: number): CfbStream => {
    const start = entries.getUint32(at + 116, true), size = entries.getUint32(at + 120, true);
    return {
      size,
      read(most = size) {
        const length = Math.min(size, most);
        if (size >= cutoff) return counted(at, join(chain(fat, start, length >>> shift), sector, 1 << shift, length));
        const { table, bytes } = (mini ??= openMini());
        const piece = (index: number): Uint8Array => bytes.subarray(index << miniShift, (index + 1) << miniShift);
        return counted(at, join(chain(table, start, length >>> miniShift), piece, 1 << miniShift, length));
      },
    };
  };

  // The entries of a storage are a binary tree. Each entry is only ever taken once, so there is no going in circles.
  const taken = new Uint8Array(directory.length / ENTRY);
  const collect = (index: number, into: Map<string, CfbStorage | CfbStream>): void => {
    const waiting = [index];
    while (waiting.length) {
      index = waiting.pop()!;
      if (index >= taken.length || taken[index]) continue;
      taken[index] = 1;
      const at = index * ENTRY, type = entries.getUint8(at + 66), name = nameAt(entries, at);
      if (type === STREAM && name) into.set(name, streamAt(at));
      if (type === STORAGE && name) {
        const inner = new Map<string, CfbStorage | CfbStream>();
        into.set(name, storage(directory, at, inner));
        storages.push([entries.getUint32(at + 76, true), inner]);
      }
      waiting.push(entries.getUint32(at + 72, true), entries.getUint32(at + 68, true));
    }
  };
  const root = new Map<string, CfbStorage | CfbStream>();
  const storages: [child: number, entries: typeof root][] = [[entries.getUint32(76, true), root]];
  taken[0] = 1;
  for (const [child, into] of storages) collect(child, into);
  // What a damaged tree has lost.
  for (let index = 1; index < taken.length; index++) {
    const name = nameAt(entries, index * ENTRY);
    if (!taken[index] && entries.getUint8(index * ENTRY + 66) === STREAM && name && !root.has(name)) root.set(name, streamAt(index * ENTRY));
  }
  return storage(directory, 0, root);
}

// The FAT is in sectors too: the header lists the first ones, and a chain of sectors of its own (the DIFAT) the rest.
function readFat(data: Uint8Array, view: DataView, shift: number, sectors: number): Uint32Array {
  const perSector = 1 << (shift - 2);
  const fat = new Uint32Array(sectors).fill(FREE);
  let at = 0;
  const add = (index: number): void => {
    const from = (index + 1) << shift;
    if (index < sectors) for (let i = 0; i < perSector && at + i < sectors && from + i * 4 + 4 <= data.length; i++) fat[at + i] = view.getUint32(from + i * 4, true);
    if (index !== FREE) at += perSector;
  };
  for (let i = 0; i < HEADER_FATS && at < sectors; i++) add(view.getUint32(76 + i * 4, true));
  let index = view.getUint32(68, true);
  while (index < sectors && at < sectors) {
    const from = (index + 1) << shift;
    if (from + (1 << shift) > data.length) break;
    const before = at;
    for (let i = 0; i < perSector - 1 && at < sectors; i++) add(view.getUint32(from + i * 4, true));
    if (at === before) break; // it lists nothing: do not follow it in circles
    index = view.getUint32(from + (perSector - 1) * 4, true);
  }
  return fat;
}

// The sectors of a chain: at most `most` and one more, and never one twice.
function chain(table: Uint32Array, start: number, most = table.length): number[] {
  const found: number[] = [];
  for (let index = start; index < table.length && found.length <= Math.min(most, table.length); index = table[index]!) found.push(index);
  return found;
}

function join(chain: readonly number[], sector: (index: number) => Uint8Array, length: number, size = chain.length * length): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.min(size, chain.length * length));
  let at = 0;
  for (const index of chain) {
    const bytes = sector(index);
    if (at >= out.length) break;
    out.set(at + bytes.length > out.length ? bytes.subarray(0, out.length - at) : bytes, at);
    at += length;
  }
  return out;
}

function numbers(bytes: Uint8Array<ArrayBuffer>): Uint32Array {
  const view = new DataView(bytes.buffer);
  return Uint32Array.from({ length: bytes.length >> 2 }, (_, i) => view.getUint32(i * 4, true));
}

function nameAt(entries: DataView, at: number): string {
  let name = '';
  for (let i = 0; i < Math.min(entries.getUint16(at + 64, true) - 2, 62); i += 2) name += String.fromCharCode(entries.getUint16(at + i, true));
  const end = name.indexOf('\0');
  return end < 0 ? name : name.slice(0, end);
}

function storage(directory: Uint8Array, at: number, entries: CfbStorage['entries']): CfbStorage {
  const clsid = readGuid(directory, at + 80);
  return { ...(clsid !== NO_CLASS && { clsid }), entries };
}

const NO_CLASS = '00000000-0000-0000-0000-000000000000';
const GUID_ORDER = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15]; // the first three numbers are little-endian

export function readGuid(data: Uint8Array, at: number): string {
  const hex = GUID_ORDER.map((i) => (data[at + i] ?? 0).toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

export function writeGuid(guid: string): Uint8Array<ArrayBuffer> {
  const hex = guid.replace(/[{}-]/g, ''), out = new Uint8Array(16);
  GUID_ORDER.forEach((from, i) => (out[from] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)));
  return out;
}

// ---- writing ----

// What can be written: a storage as it was read, or `{ entries: [['WordDocument', bytes], ['Macros', { entries: … }]] }`.
export interface CfbSource {
  readonly clsid?: string;
  readonly entries: Iterable<readonly [name: string, content: CfbSource | CfbStream | Uint8Array]>;
}

interface Entry {
  readonly name: string;
  readonly type: typeof STORAGE | typeof STREAM | typeof ROOT;
  readonly clsid?: string | undefined;
  readonly data: Uint8Array;
  readonly inside: CfbSource['entries'];
  child: number;
  left: number;
  right: number;
  red: boolean;
  start: number;
}

const SECTOR = 512;

// A version 3 file, which everything can read. It holds no dates, so the same content gives the same bytes.
export function writeCfb(root: CfbSource): Uint8Array<ArrayBuffer> {
  const directory = [makeEntry('Root Entry', root, ROOT)];
  for (let i = 0; i < directory.length; i++) { // grows as it goes
    const inside = [...directory[i]!.inside].map(([name, content]) => makeEntry(name, content)).sort(compareNames);
    directory[i]!.child = linkTree(inside, directory.length);
    directory.push(...inside);
  }

  // The content comes first, then the tables that say where it is.
  const file = new SectorWriter();
  const pieces = new SectorWriter(MINI);
  for (const entry of directory) {
    if (entry.type === STREAM && entry.data.length) entry.start = (entry.data.length < MINI_CUTOFF ? pieces : file).add(entry.data);
  }
  const mini = pieces.bytes();
  if (mini.length) directory[0]!.start = file.add(mini);
  const miniFat = mini.length ? file.add(tableBytes(pieces.next, SECTOR)) : LAST;
  const miniFatSectors = Math.ceil((pieces.next.length * 4) / SECTOR);
  const entries = new Uint8Array(Math.ceil((directory.length * ENTRY) / SECTOR) * SECTOR);
  for (let i = 0; i < entries.length / ENTRY; i++) writeEntry(entries, i * ENTRY, directory[i], mini.length);
  const directoryStart = file.add(entries);

  // The FAT has entries for its own sectors, and for those of the DIFAT that lists the ones the header has no room for.
  const perSector = SECTOR / 4, used = file.next.length;
  let fats = 0, difats = 0;
  while (fats * perSector < used + fats + difats) {
    fats++;
    difats = Math.ceil(Math.max(0, fats - HEADER_FATS) / (perSector - 1));
  }
  const firstDifat = used + fats;
  const table = [...file.next, ...new Array<number>(fats).fill(FAT_SECTOR), ...new Array<number>(difats).fill(DIFAT_SECTOR)];
  const list = Array.from({ length: fats }, (_, i) => used + i);
  const rest = list.slice(HEADER_FATS), difat: number[] = [];
  for (let i = 0; i < difats; i++) {
    const part = rest.slice(i * (perSector - 1), (i + 1) * (perSector - 1));
    difat.push(...part, ...new Array<number>(perSector - 1 - part.length).fill(FREE), i + 1 < difats ? firstDifat + i + 1 : LAST);
  }

  const header = new Uint8Array(SECTOR).fill(0xff, 76), view = new DataView(header.buffer);
  header.set(SIGNATURE);
  for (const [at, value] of [[24, 0x3e], [26, 3], [28, 0xfffe], [30, 9], [32, 6]] as const) view.setUint16(at, value, true);
  for (const [at, value] of [
    [44, fats], [48, directoryStart], [56, MINI_CUTOFF], [60, miniFat], [64, miniFatSectors], [68, difats ? firstDifat : LAST], [72, difats],
    ...list.slice(0, HEADER_FATS).map((sector, i) => [76 + i * 4, sector] as const),
  ] as const) view.setUint32(at, value, true);
  return concat([header, ...file.chunks, tableBytes(table, SECTOR), tableBytes(difat, SECTOR)]);
}

function makeEntry(name: string, content: CfbSource | CfbStream | Uint8Array, type?: typeof ROOT): Entry {
  if (name.length > 31 || !name) throw new RangeError(`'${name}' cannot be the name of a stream`);
  const links = { child: NONE, left: NONE, right: NONE, red: false, start: LAST };
  if (content instanceof Uint8Array) return { name, type: STREAM, data: content, inside: [], ...links };
  if ('read' in content) return { name, type: STREAM, data: content.read(), inside: [], ...links };
  return { name, type: type ?? STORAGE, clsid: content.clsid, data: new Uint8Array(), inside: content.entries, ...links };
}

// Shorter names come first, whatever they say. The others go by their letters one by one, so a ß does not become SS.
function compareNames(a: Entry, b: Entry): number {
  if (a.name.length !== b.name.length) return a.name.length - b.name.length;
  const [left, right] = [a, b].map(({ name }) => name.replace(/[^]/g, (letter) => {
    const upper = letter.toUpperCase();
    return upper.length === 1 ? upper : letter;
  })) as [string, string];
  return left < right ? -1 : left > right ? 1 : 0;
}

// Links sorted entries, which will be in the directory from `first` on, to a balanced tree, and returns its top. It has
// to be a red-black tree: it is one if the entries of the lowest level are red.
function linkTree(entries: readonly Entry[], first: number): number {
  const lowest = 31 - Math.clz32(entries.length);
  const link = (from: number, to: number, level: number): number => {
    if (from >= to) return NONE;
    const middle = (from + to) >> 1, entry = entries[middle]!;
    entry.left = link(from, middle, level + 1);
    entry.right = link(middle + 1, to, level + 1);
    entry.red = level === lowest && level > 0;
    return first + middle;
  };
  return link(0, entries.length, 0);
}

function writeEntry(out: Uint8Array<ArrayBuffer>, at: number, entry: Entry | undefined, miniLength: number): void {
  const view = new DataView(out.buffer, at, ENTRY);
  for (const field of [68, 72, 76]) view.setUint32(field, NONE, true);
  if (!entry) return;
  for (let i = 0; i < entry.name.length; i++) view.setUint16(i * 2, entry.name.charCodeAt(i), true);
  view.setUint16(64, (entry.name.length + 1) * 2, true);
  view.setUint8(66, entry.type);
  view.setUint8(67, entry.red ? 0 : 1);
  view.setUint32(68, entry.left, true);
  view.setUint32(72, entry.right, true);
  view.setUint32(76, entry.child, true);
  if (entry.clsid) out.set(writeGuid(entry.clsid), at + 80);
  view.setUint32(116, entry.type === STORAGE ? 0 : entry.start, true);
  view.setUint32(120, entry.type === ROOT ? miniLength : entry.data.length, true);
}

// Puts content in sectors one after the other, and keeps the table of which sector follows which.
class SectorWriter {
  readonly chunks: Uint8Array[] = [];
  readonly next: number[] = [];
  readonly #size: number;

  constructor(size = SECTOR) {
    this.#size = size;
  }

  add(content: Uint8Array): number {
    const start = this.next.length, end = start + Math.ceil(content.length / this.#size);
    for (let index = start + 1; index < end; index++) this.next.push(index);
    this.next.push(LAST);
    this.chunks.push(content);
    const over = content.length % this.#size;
    if (over) this.chunks.push(new Uint8Array(this.#size - over));
    return start;
  }

  bytes(): Uint8Array {
    return concat(this.chunks);
  }
}

function tableBytes(table: readonly number[], multiple: number): Uint8Array {
  const out = new Uint8Array(Math.ceil((table.length * 4) / multiple) * multiple).fill(0xff);
  const view = new DataView(out.buffer);
  table.forEach((value, i) => view.setUint32(i * 4, value, true));
  return out;
}
