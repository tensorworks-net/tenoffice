// Deflate decompression (RFC 1951) and the wrappers around it: zlib (RFC 1950: PNG, PDF, PowerPoint 97) and gzip
// (RFC 1952: .emz, .wmz, .svgz). Opening an office file is mostly this, so `decode` is written for speed.
//
// It keeps the next bits of the stream in `hold`, 16 or more whenever it looks something up, and finds what they mean
// in a table that is indexed with the bits themselves. An entry of a table holds
//
//   bits 0–3    how many bits the code has
//   bits 4–7    how many extra bits follow it
//   bits 8–30   the value the extra bits are added to
//   bit 31      set if the code is longer than the index: then the value is where the table for its other bits starts,
//               and the length how many those are
import { DamagedError } from '../error.ts';
import { limit } from '../limits.ts';

export class InflateError extends DamagedError {
  override name = 'InflateError';
}

// Not damaged, as far as one can tell, but more than it may be.
export class ExcessError extends InflateError {}

// The values for literals and lengths: a byte is itself, a length has END added to it. As no length is less than 3,
// there is room for BAD, what is found where no code is.
const END = 256, BAD = 257, SHORTEST = END + 3;
const LITERAL_BITS = 10, DISTANCE_BITS = 9, CODE_LENGTH_BITS = 7;

// The order in which a block gives the lengths of the codes for code lengths.
export const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15] as const;

// Deflate cannot do better than 258 bytes for two bits, so a size beyond that is a lie.
export const BEST_RATIO = 1032;

// Matches reach back so far. What is given out in pieces keeps that much of what went before.
const WINDOW = 2 ** 15, PIECE = 2 ** 16, LONGEST_MATCH = 258;

// Raw deflate data. `size` is what the result is expected to have; a wrong one costs time, not the result.
export const inflate = (source: Uint8Array, size?: number): Uint8Array<ArrayBuffer> => new Inflater(source, 0, size).run();

// How much so many bytes may come to. Little is never too much, however well it is compressed.
const PLENTY = 2 ** 26;
export const mostFrom = (packed: number): number => Math.min(limit('unpacked'), Math.max(PLENTY, packed * limit('ratio')));

export class Inflater {
  at: number; // when it has run: where the compressed data ends
  readonly #source: Uint8Array;
  readonly #size: number | undefined;
  readonly #most: number;
  #out = new Uint8Array();
  #written = 0;          // of it
  #given = 0;            // what has been in it before
  #inBlock = false;      // whose codes are in the tables
  #isLast = 0;
  #hold = 0;
  #bits = 0;
  #literals = FIXED_LITERAL_TABLE;
  #distances = FIXED_DISTANCE_TABLE;

  // It may come to `most` bytes: more is an attempt to use up the memory.
  constructor(source: Uint8Array, at: number, size?: number, most = mostFrom(source.length)) {
    this.#source = source;
    this.#size = size;
    this.#most = most;
    this.at = at;
  }

  // Whether it has said itself that this is the end, and not only stopped.
  get isEnded(): boolean {
    return this.#isLast === 1;
  }

  // How many bytes have come out so far.
  get length(): number {
    return this.#given + this.#written;
  }

  run(): Uint8Array<ArrayBuffer> {
    const rest = Math.max(0, this.#source.length - this.at);
    this.#out = new Uint8Array(Math.min(this.#size ?? rest * 4, rest * BEST_RATIO, this.#most, 2 ** 28)); // the size may be a lie
    while (!this.#advance(Infinity));
    return this.#written === this.#out.length ? this.#out : this.#out.slice(0, this.#written);
  }

  // As far as it can be read, and no more than so many bytes.
  some(most: number): Uint8Array<ArrayBuffer> {
    const start = this.at, found = this.#before(most);
    if (this.at - (this.#bits >> 3) <= this.#source.length) return found;
    // It is cut off, and the last bytes came of the zeros that are read after the end. With ones there they are others.
    const longer = new Uint8Array(this.#source.length + 8).fill(255);
    longer.set(this.#source);
    const other = new Inflater(longer, start).#before(most), end = found.findIndex((byte, i) => byte !== other[i]);
    return end < 0 ? found : found.slice(0, end);
  }

  // What comes before any damage.
  #before(most: number): Uint8Array<ArrayBuffer> {
    this.#out = new Uint8Array(Math.min(most, Math.max(0, this.#source.length - this.at) * BEST_RATIO) + LONGEST_MATCH);
    try { this.#advance(most); } catch (error) { if (!(error instanceof InflateError)) throw error; }
    return this.#out.slice(0, Math.min(most, this.#written));
  }

  // The same one after the other, so that a large part never is in memory as a whole. A piece is gone when the next is
  // asked for: they are all in one place.
  *pieces(): Generator<Uint8Array> {
    this.#out = new Uint8Array(WINDOW + PIECE + LONGEST_MATCH);
    for (let isEnd = false, from = 0; !isEnd; ) {
      isEnd = this.#advance(WINDOW + PIECE);
      const written = this.#written, kept = Math.min(written, WINDOW);
      if (written > from) yield this.#out.subarray(from, written);
      this.#out.copyWithin(0, written - kept, written);
      this.#given += written - kept;
      if (this.#given > this.#most) throw this.#tooMuch();
      this.#written = from = kept;
    }
  }

  // Goes on until there are so many bytes, or to the end, which it tells.
  #advance(until: number): boolean {
    while (this.#written < until) {
      if (!this.#inBlock) {
        if (this.#isLast || this.#isAll()) {
          this.at -= this.#bits >> 3;
          if (this.at > this.#source.length) throw new InflateError('The compressed data ends too early');
          return true;
        }
        this.#isLast = this.#take(1);
        const type = this.#take(2);
        if (type === 0) this.#copyStored();
        else if (type === 1) this.#useFixedCodes();
        else if (type === 2) this.#readCodes();
        else throw new InflateError('Not deflated data');
        this.#inBlock = type > 0;
      }
      if (this.#inBlock) this.#inBlock = !this.#decode(until);
    }
    return false;
  }

  // A writer that only flushes leaves out the last block, as PowerPoint does. That is no damage if the data ends there and
  // everything that was announced has come.
  #isAll(): boolean {
    return this.#given + this.#written === this.#size && this.at - (this.#bits >> 3) >= this.#source.length;
  }

  #take(count: number): number {
    if (this.#bits < count) {
      this.#hold |= next16(this.#source, this.at) << this.#bits;
      this.at += 2;
      this.#bits += 16;
    }
    const value = this.#hold & ((1 << count) - 1);
    this.#hold >>>= count;
    this.#bits -= count;
    return value;
  }

  #peek(count: number): number {
    const value = this.#take(count);
    this.#hold = (this.#hold << count) | value;
    this.#bits += count;
    return value;
  }

  // The output, with room for this many bytes in all.
  #room(size: number): Uint8Array<ArrayBuffer> {
    if (size > this.#out.length) {
      if (size > this.#most) throw this.#tooMuch();
      const larger = new Uint8Array(Math.max(size, Math.min(this.#out.length * 2, this.#most), 1024));
      larger.set(this.#out);
      this.#out = larger;
    }
    return this.#out;
  }

  #tooMuch(): ExcessError {
    return new ExcessError(`It would unpack to more than ${Math.round(this.#most / 1e6)} MB`);
  }

  // From the next whole byte on: the length twice, the second time inverted, then the bytes.
  #copyStored(): void {
    const source = this.#source, from = this.at - (this.#bits >> 3) + 4;
    if (from > source.length) throw new InflateError('The compressed data ends too early');
    const count = source[from - 4]! | (source[from - 3]! << 8);
    if ((count ^ (source[from - 2]! | (source[from - 1]! << 8))) !== 0xffff) throw new InflateError('Not deflated data');
    this.at = from + count;
    if (this.at > source.length) throw new InflateError('The compressed data ends too early');
    this.#room(this.#written + count).set(source.subarray(from, this.at), this.#written);
    this.#written += count;
    this.#hold = this.#bits = 0;
  }

  #useFixedCodes(): void {
    this.#literals = FIXED_LITERAL_TABLE;
    this.#distances = FIXED_DISTANCE_TABLE;
  }

  // The lengths of the block's codes, which are themselves in a Huffman code.
  #readCodes(): void {
    const literalCount = this.#take(5) + 257, distanceCount = this.#take(5) + 1, codeLengthCount = this.#take(4) + 4;
    const codeLengths = new Uint8Array(19);
    for (let i = 0; i < codeLengthCount; i++) codeLengths[CODE_LENGTH_ORDER[i]!] = this.#take(3);
    // Dynamic blocks need their own writable tables. Reuse the distance table for the code lengths first.
    const codes = this.#distances === FIXED_DISTANCE_TABLE ? new Int32Array(1 << DISTANCE_BITS) : this.#distances;
    buildTable(codes, CODE_LENGTH_BITS, codeLengths, CODE_LENGTHS);

    const lengths = new Uint8Array(literalCount + distanceCount);
    for (let i = 0; i < lengths.length; ) {
      const entry = codes[this.#peek(CODE_LENGTH_BITS)]!, code = entry >>> 8;
      this.#take(entry & 15);
      if (code < 16) { lengths[i++] = code; continue; }
      const times = code === 16 ? 3 + this.#take(2) : code === 17 ? 3 + this.#take(3) : 11 + this.#take(7);
      if (code > 18 || (code === 16 && i === 0) || i + times > lengths.length) throw new InflateError('Not deflated data');
      if (code === 16) lengths.fill(lengths[i - 1]!, i, i + times);
      i += times;
    }
    this.#literals = buildTable(this.#literals === FIXED_LITERAL_TABLE ? undefined : this.#literals, LITERAL_BITS, lengths.subarray(0, literalCount), LITERALS);
    this.#distances = buildTable(codes, DISTANCE_BITS, lengths.subarray(literalCount), DISTANCES);
  }

  // The bytes and matches of a block, until there are so many bytes or the block ends, which it tells. Everything is in local
  // variables, which makes it several times as fast.
  #decode(until: number): boolean {
    const source = this.#source, literals = this.#literals, distances = this.#distances;
    let out = this.#out, written = this.#written, at = this.at, hold = this.#hold, bits = this.#bits, isEnd = false;
    try {
      while (written < until) {
        if (bits < 16) { hold |= next16(source, at) << bits; at += 2; bits += 16; }
        let entry = literals[hold & ((1 << LITERAL_BITS) - 1)]!;
        if (entry < 0) entry = literals[((entry >>> 8) & 0x7fffff) + ((hold >>> LITERAL_BITS) & ((1 << (entry & 15)) - 1))]!;
        hold >>>= entry & 15;
        bits -= entry & 15;
        const value = entry >>> 8;
        if (value < END) {
          if (written === out.length) out = this.#room(written + 1);
          out[written++] = value;
          continue;
        }
        if (value === END) {
          isEnd = true;
          break;
        }
        if (value < SHORTEST) throw new InflateError('Not deflated data');

        if (bits < 16) { hold |= next16(source, at) << bits; at += 2; bits += 16; }
        let extra = (entry >>> 4) & 15;
        const count = value - END + (hold & ((1 << extra) - 1));
        hold >>>= extra;
        bits -= extra;

        if (bits < 16) { hold |= next16(source, at) << bits; at += 2; bits += 16; }
        entry = distances[hold & ((1 << DISTANCE_BITS) - 1)]!;
        if (entry < 0) entry = distances[((entry >>> 8) & 0x7fffff) + ((hold >>> DISTANCE_BITS) & ((1 << (entry & 15)) - 1))]!;
        hold >>>= entry & 15;
        bits -= entry & 15;

        if (bits < 16) { hold |= next16(source, at) << bits; at += 2; bits += 16; }
        extra = (entry >>> 4) & 15;
        const distance = (entry >>> 8) + (hold & ((1 << extra) - 1));
        hold >>>= extra;
        bits -= extra;

        let from = written - distance;
        if (distance === 0 || from < 0) throw new InflateError('Not deflated data');
        const end = written + count;
        if (end > out.length) out = this.#room(end);
        if (count > 48 && distance >= count) {
          out.copyWithin(written, from, from + count);
          written = end;
        } else while (written < end) out[written++] = out[from++]!; // may repeat what it has just written
      }
    } finally {                            // what there is counts even if there is damage behind it
      this.#written = written;
      this.at = at;
      this.#hold = hold;
      this.#bits = bits;
    }
    return isEnd;
  }
}

// Two bytes. Behind the end are zeros, but only a few: enough for the last code, which may be shorter than what is
// looked up.
function next16(source: Uint8Array, at: number): number {
  return at + 1 < source.length ? source[at]! | (source[at + 1]! << 8) : last8(source, at);
}

function last8(source: Uint8Array, at: number): number {
  if (at > source.length + 4) throw new InflateError('The compressed data ends too early');
  return source[at] ?? 0;
}

// ---- tables ----

// What the symbols of each alphabet mean, as entries that lack the length of the code.
const CODE_LENGTHS = Int32Array.from({ length: 19 }, (_, symbol) => symbol << 8);
const LITERALS = Int32Array.from({ length: 288 }, (_, symbol) => {
  if (symbol <= END) return symbol << 8;
  if (symbol >= 285) return (symbol === 285 ? END + 258 : BAD) << 8;
  const [base, extra] = steps(symbol - 257, 4);
  return ((SHORTEST + base) << 8) | (extra << 4);
});
const DISTANCES = Int32Array.from({ length: 32 }, (_, symbol) => {
  if (symbol >= 30) return 0;
  const [base, extra] = steps(symbol, 2);
  return ((1 + base) << 8) | (extra << 4);
});

// Lengths and distances both go up in groups of symbols, each group with one more extra bit than the one before.
export function steps(symbol: number, group: number): [base: number, extra: number] {
  const extra = Math.max(0, Math.floor(symbol / group) - 1);
  return [extra ? (group + (symbol % group)) << extra : symbol, extra];
}

export const FIXED_LITERALS = Uint8Array.from({ length: 288 }, (_, symbol) => (symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8));
export const FIXED_DISTANCES = new Uint8Array(32).fill(5);

// Fills a table for the canonical Huffman code that has these code lengths.
function buildTable(table: Int32Array | undefined, index: number, lengths: Uint8Array, meanings: Int32Array): Int32Array {
  const next = firstCodes(lengths);
  let longest = 0;
  for (let i = 0; i < lengths.length; i++) longest = Math.max(longest, lengths[i]!);
  const size = 1 << index, rest = longest - index;
  // Most small parts have no long codes at all. Otherwise there is at most one secondary table per two
  // symbols, plus a possibly incomplete last one.
  const needed = size + (rest > 0 ? (lengths.length / 2 + 1) << rest : 0);
  if (!table || table.length < needed) table = new Int32Array(needed);
  const missing = meanings === DISTANCES ? 1 : (BAD << 8) | 1;
  table.fill(missing, 0, size);
  let used = size;
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const length = lengths[symbol]!;
    if (!length) continue;
    const entry = meanings[symbol]! | length;
    const bits = reverse(next[length]!++, length);
    if (length <= index) {
      for (let i = bits; i < size; i += 1 << length) table[i] = entry;
      continue;
    }
    const start = bits & (size - 1);
    if (table[start]! >= 0) {
      table[start] = (1 << 31) | (used << 8) | rest;
      table.fill(missing, used, (used += 1 << rest));
    }
    const inner = (table[start]! >>> 8) & 0x7fffff;
    for (let i = bits >> index; i < 1 << rest; i += 1 << (length - index)) table[inner + i] = entry;
  }
  return table;
}

// Canonical codes count up through the symbols of each length, shorter ones first: these are where each length starts.
export function firstCodes(lengths: Uint8Array): Uint16Array {
  const first = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i++) first[lengths[i]!]!++;
  first[0] = 0;
  let code = 0;
  for (let length = 1; length < 16; length++) {
    const count = first[length]!;
    first[length] = code;
    code += count;
    if (code > 1 << length) throw new InflateError('Not deflated data');
    code <<= 1;
  }
  return first;
}

// Codes are in the stream with their first bit first, other numbers with their last. A code fits in two bytes.
const REVERSED = Uint8Array.from({ length: 256 }, (_, byte) => {
  let result = 0;
  for (let i = 0; i < 8; i++, byte >>= 1) result = (result << 1) | (byte & 1);
  return result;
});

export function reverse(code: number, length: number): number {
  return ((REVERSED[code & 255]! << 8) | REVERSED[code >>> 8]!) >>> (16 - length);
}

// Shared by every fixed block. Stored blocks need no table allocation either.
const FIXED_LITERAL_TABLE = buildTable(undefined, LITERAL_BITS, FIXED_LITERALS, LITERALS);
const FIXED_DISTANCE_TABLE = buildTable(undefined, DISTANCE_BITS, FIXED_DISTANCES, DISTANCES);

// ---- wrappers ----

// Zlib data. The checksum behind it is not looked at: whoever has a damaged picture would rather see it.
export const unzlib = (source: Uint8Array, size?: number): Uint8Array<ArrayBuffer> => zlibInflater(source, size).run();

// As much of it as is not damaged or missing, and no more than there is use for.
export const unzlibSome = (source: Uint8Array, most: number): Uint8Array<ArrayBuffer> => zlibInflater(source).some(most);

export function zlibInflater(source: Uint8Array, size?: number, most?: number): Inflater {
  const [method = 0, flags = 0] = source;
  if ((method & 15) !== 8 || ((method << 8) | flags) % 31) throw new InflateError('Not zlib data');
  return new Inflater(source, flags & 32 ? 6 : 2, size, most);
}

export const isGzip = (data: Uint8Array): boolean => data[0] === 0x1f && data[1] === 0x8b && data[2] === 8;

export function gunzip(source: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!isGzip(source)) throw new InflateError('Not gzip data');
  const flags = source[3]!;
  let at = 10;
  if (flags & 4) at += 2 + (source[at]! | (source[at + 1]! << 8));
  if (flags & 8) at = source.indexOf(0, at) + 1 || source.length;  // the file's name
  if (flags & 16) at = source.indexOf(0, at) + 1 || source.length; // a comment
  if (flags & 2) at += 2;
  return new Inflater(source, at).run();
}
