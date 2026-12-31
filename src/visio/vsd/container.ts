// How the binary drawings of Visio 1 to 2010 are laid out: one stream, `VisioDocument`, in which pointers lead
// to parts, and the parts of some kinds hold pointers to more. Nobody has published this format. What is here was found out by
// comparing drawings with the same ones in Visio's later formats.
import { DamagedError } from '../../core/error.ts';
import { crc32 } from '../../core/package/checksum.ts';
import { Room } from '../../core/package/room.ts';

export interface Pointer {
  readonly type: number;
  readonly format: number;                 // bits, see below
  readonly offset: number;
  readonly length: number;
}

export interface Part {
  readonly type: number;
  readonly data: Uint8Array;               // unpacked, and without its length
  readonly isStream: boolean;              // it is made of records, see chunks.ts
  readonly parts: readonly Pointer[];      // the number of an entry is the number of what it leads to, and so there are empty ones
  readonly order: readonly number[];       // those that count, in their order
}

const COMPRESSED = 2, LISTS = 0x10, CHUNKS = 0x80;
const SIGNATURE = 'Visio (TM) Drawing\r\n', VERSION = 0x1a, FIRST = 0x24, NONE = 0;
const MOST_PARTS = 65_536, PICTURE = 0x0c;
const EMPTY: List = { parts: [], order: [] };

export interface Container {
  readonly version: number;                // 1–5, 6 (Visio 2000 and 2002) or 11 (2003 to 2010)
  readonly isWide: boolean;                // texts have two bytes a letter, else one, and the font says what they mean
  readonly root: Part;
  open(pointer: Pointer | undefined): Part | undefined;
  spend(bytes: number): void;              // for what a few bytes make much of, in the same account as what is unpacked
  lose(): void;                            // something is said to be there that cannot be found
}

export function readContainer(data: Uint8Array, lose: () => void = () => {}): Container {
  if (data.length < FIRST + 20 || [...SIGNATURE].some((letter, i) => data[i] !== letter.charCodeAt(0))) throw new DamagedError('There is no Visio drawing in the file');
  const version = data[VERSION]!, isOld = version < 6, view = viewOf(data), room = new Room(data.length), read = isOld ? readOldPointer : readPointer;

  // Stencils store the same large picture again in every master that uses it. Compare the compressed bytes before
  // unpacking and still charge the full size of every copy to the drawing.
  const pictures = new Map<number, { given: Uint8Array; content: Uint8Array }>();
  let space = 32 * 1024 * 1024;
  const picture = (given: Uint8Array): Uint8Array => {
    const key = crc32(given), known = pictures.get(key);
    if (known && known.given.length === given.length) {
      let at = 0;
      while (at < given.length && given[at] === known.given[at]) at++;
      if (at === given.length) { room.take(known.content.length + 4); return known.content; }
    }
    const content = unpack(given, room).subarray(4);
    if (!known && content.length && space >= content.length + 128) {
      pictures.set(key, { given, content });
      space -= content.length + 128;
    }
    return content;
  };

  const open = (pointer: Pointer | undefined): Part | undefined => {
    if (!pointer || pointer.type === NONE || !pointer.length) return undefined;
    if (pointer.offset + pointer.length > data.length) { lose(); return undefined; }
    const { type, format, offset, length } = pointer, given = data.subarray(offset, offset + length);
    room.take(length + 64); // the smallest ones cost something as well
    const isStream = (format & CHUNKS) !== 0;
    let content = given;
    if (format & COMPRESSED) {
      if (isStream) content = unpack(given, room);
      else if (type === PICTURE && length >= 512) content = picture(given);
      else content = unpack(given, room).subarray(4);
    }
    // Some Visio 3 masters omit the list flag, even for nonempty pointer tables.
    const list = (format & LISTS || (isOld && type === 0x1e)) && !isStream ? (isOld ? oldListIn(content, type) : listIn(content)) : EMPTY;
    return { type, data: content, isStream, parts: list.parts, order: list.order };
  };
  const root = open(read(view, FIRST));
  if (!root) throw new DamagedError('The parts of the drawing cannot be found');
  return { version, isWide: version >= 11, root, open, spend: (bytes) => room.take(bytes), lose };
}

export const viewOf = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.byteLength);

// The second number is where the part was in the memory of the program that wrote it.
const POINTER = 18, OLD_POINTER = 16;
const readPointer = (view: DataView, at: number): Pointer =>
  ({ type: view.getUint32(at, true), offset: view.getUint32(at + 8, true), length: view.getUint32(at + 12, true), format: view.getUint16(at + 16, true) });
const readOldPointer = (view: DataView, at: number): Pointer =>
  ({ type: view.getUint16(at, true) & 0xff, format: view.getUint16(at + 2, true) & 0xff, offset: view.getUint32(at + 8, true), length: view.getUint32(at + 12, true) });

type List = Pick<Part, 'parts' | 'order'>;

// First where the list is: how many entries, and those. The number before it says how many there are of the numbers that follow,
// which give the order.
function listIn(data: Uint8Array): List {
  const view = viewOf(data), at = data.length >= 4 ? view.getUint32(0, true) : 0;
  if (at < 4 || at + 8 > data.length) return { parts: [], order: [] };
  const count = Math.min(view.getUint32(at, true), Math.floor((data.length - at - 8) / POINTER), MOST_PARTS), after = at + 8 + count * POINTER;
  const ordered = Math.min(view.getUint32(at - 4, true), Math.floor((data.length - after) / 4), MOST_PARTS);
  return {
    parts: Array.from({ length: count }, (_, i) => readPointer(view, at + 8 + i * POINTER)),
    order: Array.from({ length: ordered }, (_, i) => view.getUint32(after + i * 4, true)),
  };
}

// What comes before the list is as long as it ever is in a part of that kind.
// The page, styles and shapes in version 2 have their own pointer tables. Later versions usually pack these in records.
const OLD_LISTS: Readonly<Record<number, number>> = { 0x0d: 18, 0x14: 130, 0x15: 66, 0x18: 46, 0x1a: 18, 0x1d: 30, 0x1e: 54 }, OLD_LIST = 10;

function oldListIn(data: Uint8Array, type: number): List {
  const view = viewOf(data), at = type >= 0x46 && type <= 0x4f ? 30 : OLD_LISTS[type] ?? OLD_LIST;
  if (at + 2 > data.length) return { parts: [], order: [] };
  const count = view.getUint16(at, true), after = at + 2 + count * OLD_POINTER, ordered = view.getUint16(at - 2, true);
  // The page and master orders can have spare slots after the declared
  // length. Visio 3 templates and 4.1/5 stencils leave deleted or moved
  // IDs there. Only the declared order is live.
  const end = after + ordered * 2;
  if (end > data.length) return EMPTY;
  const orderedList = type === 0x1d || type === 0x27;
  if (!orderedList || (data.length - end) % 2) for (let i = end; i < data.length; i++) if (data[i]) return EMPTY;
  return {
    parts: Array.from({ length: count }, (_, i) => readOldPointer(view, at + 2 + i * OLD_POINTER)),
    order: Array.from({ length: ordered }, (_, i) => view.getUint16(after + i * 2, true)),
  };
}

// ---- compression ----

const RING = 4096, START = RING - 18;

// LZSS: a byte for the next eight things, a bit each. Set, it is a byte; else two bytes with a place in the last 4096 bytes and how
// many from there on, 3 to 18. The places are those of a ring, which is full of zeros when it begins.
function unpack(data: Uint8Array, room: Room): Uint8Array {
  const size = unpackedSize(data);
  room.take(size);
  const out = new Uint8Array(size);
  for (let at = 0, to = 0; at < data.length;) {
    const flags = data[at++]!;
    for (let bit = 0; bit < 8 && at < data.length; bit++) {
      if (flags >> bit & 1) { out[to++] = data[at++]!; continue; }
      if (at + 1 >= data.length) return out;
      const low = data[at++]!, high = data[at++]!, back = (START + to - (low | (high & 0xf0) << 4) - 1 & RING - 1) + 1;
      const end = to + (high & 15) + 3;
      if (to < back) to = Math.min(end, back);
      for (; to < end; to++) out[to] = out[to - back]!;
    }
  }
  return out;
}

// For each flag byte, the positions of the length bytes in the next eight tokens.
// Counting them this way avoids repeating the decoder's eight branches to size the output.
const LENGTHS = new Uint8Array(256 * 9); // count, then up to eight offsets
for (let flags = 0; flags < 256; flags++) {
  const row = flags * 9;
  let count = 0;
  for (let bit = 0; bit < 8; bit++) if (!(flags >> bit & 1)) {
    count++;
    LENGTHS[row + count] = bit + count;
  }
  LENGTHS[row] = count;
}

function unpackedSize(data: Uint8Array): number {
  let size = 0, at = 0;
  while (at + 17 <= data.length) {
    const row = data[at++]! * 9, copies = LENGTHS[row]!;
    size += 8 + 2 * copies;
    for (let i = row + 1; i <= row + copies; i++) size += data[at + LENGTHS[i]!]! & 15;
    at += 8 + copies;
  }
  while (at < data.length) {
    const flags = data[at++]!;
    for (let bit = 0; bit < 8 && at < data.length; bit++) {
      if (flags >> bit & 1) { size++; at++; }
      else if (at + 1 >= data.length) return size;
      else { size += (data[at + 1]! & 15) + 3; at += 2; }
    }
  }
  return size;
}
