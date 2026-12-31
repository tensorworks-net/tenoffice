// Deflate compression (RFC 1951), and the zlib wrapper around it (RFC 1950). Repeated strings are found through hash
// chains, with a look at whether the next byte starts a longer one ("lazy matching"), and each block gets the Huffman
// codes that suit it. The same bytes always give the same result.
import { adler32 } from './checksum.ts';
import { CODE_LENGTH_ORDER, FIXED_DISTANCES, FIXED_LITERALS, firstCodes, reverse } from './inflate.ts';

// How hard to look for matches: how many earlier places to try, a quarter of them if the byte before has a match of
// `good` bytes, none if that has `fine`. A match of `enough` ends the search. What a match covers is remembered, to be found
// later, if it is not longer than `noted`.
const EFFORT = {
  fast: { tries: 4, good: 4, fine: 4, enough: 32, noted: 8 },
  normal: { tries: 32, good: 8, fine: 32, enough: 128, noted: 258 },
} as const;
export type Effort = keyof typeof EFFORT;

const WINDOW = 1 << 15;
const SHORTEST = 3, LONGEST = 258; // of matches; but three bytes save next to nothing, so only WORTHWHILE ones are looked for
const WORTHWHILE = 4;
const END = 256;
const BLOCK = 1 << 15; // bytes and matches in a block

export function deflate(source: Uint8Array, effort: Effort = 'normal'): Uint8Array<ArrayBuffer> {
  const out = new BitWriter(source.length);
  compress(out, source, effort, true);
  return out.finish();
}

// The same for data in pieces. What repeats is found across their borders, too, for which the end of each is copied: they
// should have some hundred kilobytes.
export class Deflater {
  readonly #out = new BitWriter(0);
  #before: Uint8Array = new Uint8Array();

  add(piece: Uint8Array, effort: Effort = 'normal'): void {
    if (!piece.length) return;
    const source = new Uint8Array(this.#before.length + piece.length);
    source.set(this.#before);
    source.set(piece, this.#before.length);
    compress(this.#out, source, effort, false, this.#before.length);
    this.#before = source.slice(-WINDOW);
  }

  finish(): Uint8Array<ArrayBuffer> {
    compress(this.#out, new Uint8Array(), 'normal', true);
    return this.#out.finish();
  }
}

// All after the first `from` bytes, which have been written before.
function compress(out: BitWriter, source: Uint8Array, effort: Effort, isLast: boolean, from = 0): void {
  const { tries, good, fine, enough, noted } = EFFORT[effort];
  const length = source.length, last = length - WORTHWHILE;
  // Matches start at arbitrary offsets, including inside a view of a larger buffer.
  const words = new DataView(source.buffer, source.byteOffset, length);
  const hashBits = Math.min(15, Math.max(8, 32 - Math.clz32(length)));
  const recent = new Int32Array(1 << hashBits).fill(-1);     // the last place with each hash
  const previous = new Int32Array(Math.min(WINDOW, length)); // and for each place the one before it with its hash
  const block = new Int32Array(Math.min(BLOCK, length));     // a byte as it is, a match as its length << 16 | distance
  let count = 0, blockStart = from;
  let pending = 0;     // the match that starts at the byte before, waiting to see if there is a longer one here
  let waiting = false; // whether the byte before is still to be written, with a match or without

  for (let at = 0; at < from && at <= last; at++) {
    const hash = hashOf(words.getUint32(at, true), hashBits);
    previous[at & (WINDOW - 1)] = recent[hash]!;
    recent[hash] = at;
  }
  for (let at = from; at < length; ) {
    let found = 0;
    const best = pending >>> 16;
    if (at <= last && best < fine) {
      const first = words.getUint32(at, true), hash = hashOf(first, hashBits);
      let candidate = recent[hash]!;
      previous[at & (WINDOW - 1)] = candidate;
      recent[hash] = at;
      const most = Math.min(LONGEST, length - at), oldest = Math.max(at - WINDOW, -1);
      let longest = Math.max(best, WORTHWHILE - 1);
      for (let left = best < good ? tries : tries >> 2; candidate > oldest && left && longest < most; left--) {
        if (words.getUint32(candidate, true) === first && source[candidate + longest] === source[at + longest]) {
          let same = WORTHWHILE;
          // Compare four more bytes at a time, high byte first so that the leading zeros count
          // the common prefix. Only the last one to three bytes may need individual comparisons.
          while (same <= most - 4) {
            const diff = words.getUint32(candidate + same) ^ words.getUint32(at + same);
            if (diff) { same += Math.clz32(diff) >>> 3; break; }
            same += 4;
          }
          while (same < most && source[candidate + same] === source[at + same]) same++;
          if (same > longest) {
            longest = same;
            found = (same << 16) | (at - candidate);
            if (same >= enough) break;
          }
        }
        candidate = previous[candidate & (WINDOW - 1)]!;
      }
    }

    if (best && !found) {
      // The match before stays.
      block[count++] = pending;
      const end = at - 1 + best;
      if (best < fine) at++; // this one is in the chains already
      for (; at < end && best <= noted; at++) {
        if (at > last) continue;
        const hash = hashOf(words.getUint32(at, true), hashBits);
        previous[at & (WINDOW - 1)] = recent[hash]!;
        recent[hash] = at;
      }
      at = end;
      pending = 0;
      waiting = false;
    } else {
      if (waiting) block[count++] = source[at - 1]!;
      pending = found;
      waiting = true;
      at++;
    }
    if (count === BLOCK) {
      const end = waiting ? at - 1 : at;
      writeBlock(out, block, source.subarray(blockStart, end), false);
      count = 0;
      blockStart = end;
    }
  }
  if (waiting) block[count++] = source[length - 1]!;
  writeBlock(out, block.subarray(0, count), source.subarray(blockStart), isLast);
}

const hashOf = (four: number, bits: number): number => Math.imul(four, 0x9e3779b1) >>> (32 - bits);

export function zlib(source: Uint8Array, effort?: Effort): Uint8Array<ArrayBuffer> {
  const body = deflate(source, effort);
  const out = new Uint8Array(body.length + 6);
  out.set([0x78, 0x9c]);
  out.set(body, 2);
  new DataView(out.buffer).setUint32(body.length + 2, adler32(source));
  return out;
}

// ---- blocks ----

// The symbol for a length less 3 or a distance less 1. They go up in groups of `1 << bits` symbols, each group with
// one more extra bit than the one before; the extra bits are the lowest ones of the value.
function symbolOf(value: number, bits: number): number {
  const extra = extraOf(value, bits);
  return (extra << bits) + (value >> extra);
}
const extraOf = (value: number, bits: number): number => Math.max(0, 31 - Math.clz32(value) - bits);

const lengthSymbol = (length: number): number => (length === LONGEST ? 285 : 257 + symbolOf(length - SHORTEST, 2));
const distanceSymbol = (distance: number): number => symbolOf(distance - 1, 1);
const lengthExtra = (length: number): number => (length === LONGEST ? 0 : extraOf(length - SHORTEST, 2));
const distanceExtra = (distance: number): number => extraOf(distance - 1, 1);

function writeBlock(out: BitWriter, block: Int32Array, bytes: Uint8Array, last: boolean): void {
  const literalUse = new Uint32Array(286), distanceUse = new Uint32Array(30);
  let extraBits = 0;
  literalUse[END] = 1;
  for (const item of block) {
    if (item <= 255) { literalUse[item]!++; continue; }
    const length = item >>> 16, distance = item & 0xffff;
    literalUse[lengthSymbol(length)]!++;
    distanceUse[distanceSymbol(distance)]!++;
    extraBits += lengthExtra(length) + distanceExtra(distance);
  }

  // Three ways to write it. The shortest wins.
  const literals = codeLengths(literalUse, 15), distances = codeLengths(distanceUse, 15);
  const table = describe(literals, distances);
  const own = table.bits + cost(literalUse, literals) + cost(distanceUse, distances) + extraBits;
  const fixed = cost(literalUse, FIXED_LITERALS) + cost(distanceUse, FIXED_DISTANCES) + extraBits;
  const stored = bytes.length * 8 + Math.ceil((bytes.length || 1) / 0xffff) * 40;

  if (stored < Math.min(own, fixed)) {
    for (let at = 0; at < bytes.length; at += 0xffff) {
      const part = bytes.subarray(at, at + 0xffff);
      out.write(last && at + 0xffff >= bytes.length ? 1 : 0, 3);
      out.stored(part);
    }
    return;
  }
  out.write((last ? 1 : 0) | (own < fixed ? 2 << 1 : 1 << 1), 3);
  if (own < fixed) table.write(out);
  const [literalLengths, distanceLengths] = own < fixed ? [literals, distances] : [FIXED_LITERALS, FIXED_DISTANCES];
  const literalCodes = codesOf(literalLengths), distanceCodes = codesOf(distanceLengths);
  for (const item of block) {
    if (item <= 255) { out.write(literalCodes[item]!, literalLengths[item]!); continue; }
    const length = item >>> 16, distance = item & 0xffff;
    let symbol = lengthSymbol(length), extra = lengthExtra(length);
    out.write(literalCodes[symbol]!, literalLengths[symbol]!);
    if (extra) out.write((length - SHORTEST) & ((1 << extra) - 1), extra);
    symbol = distanceSymbol(distance);
    extra = distanceExtra(distance);
    out.write(distanceCodes[symbol]!, distanceLengths[symbol]!);
    if (extra) out.write((distance - 1) & ((1 << extra) - 1), extra);
  }
  out.write(literalCodes[END]!, literalLengths[END]!);
}

function cost(use: Uint32Array, lengths: Uint8Array): number {
  let bits = 0;
  for (let symbol = 0; symbol < use.length; symbol++) bits += use[symbol]! * lengths[symbol]!;
  return bits;
}

function codesOf(lengths: Uint8Array): Uint16Array {
  const next = firstCodes(lengths), codes = new Uint16Array(lengths.length);
  for (let symbol = 0; symbol < codes.length; symbol++) codes[symbol] = reverse(next[lengths[symbol]!]!++, lengths[symbol]!);
  return codes;
}

// The code lengths of a block, run-length encoded, in a Huffman code of their own.
function describe(literals: Uint8Array, distances: Uint8Array): { bits: number; write(out: BitWriter): void } {
  const used = (lengths: Uint8Array, least: number): Uint8Array => lengths.subarray(0, Math.max(least, lengths.findLastIndex(Boolean) + 1));
  const some = used(literals, 257), others = used(distances, 1);
  const lengths = [...some, ...others];
  const items: { symbol: number; extra: number; bits: number }[] = [];
  for (let at = 0; at < lengths.length; ) {
    const length = lengths[at]!;
    let run = 1;
    while (at + run < lengths.length && lengths[at + run] === length) run++;
    at += run;
    if (length) {
      items.push({ symbol: length, extra: 0, bits: 0 });
      run--;
    }
    while (run >= 3) {
      const [symbol, least, most, bits] = length ? [16, 3, 6, 2] as const : run > 10 ? [18, 11, 138, 7] as const : [17, 3, 10, 3] as const;
      const times = Math.min(run, most);
      items.push({ symbol, extra: times - least, bits });
      run -= times;
    }
    for (; run; run--) items.push({ symbol: length, extra: 0, bits: 0 });
  }

  const use = new Uint32Array(19);
  for (const { symbol } of items) use[symbol]!++;
  const itemLengths = codeLengths(use, 7), codes = codesOf(itemLengths);
  const count = Math.max(4, CODE_LENGTH_ORDER.findLastIndex((symbol) => itemLengths[symbol]) + 1);
  return {
    bits: 14 + count * 3 + cost(use, itemLengths) + items.reduce((sum, { bits }) => sum + bits, 0),
    write(out) {
      out.write(some.length - 257, 5);
      out.write(others.length - 1, 5);
      out.write(count - 4, 4);
      for (const symbol of CODE_LENGTH_ORDER.slice(0, count)) out.write(itemLengths[symbol]!, 3);
      for (const { symbol, extra, bits } of items) {
        out.write(codes[symbol]!, itemLengths[symbol]!);
        out.write(extra, bits);
      }
    },
  };
}

// The Huffman code for symbols used so often, as the length of each symbol's code, none longer than `limit`.
export function codeLengths(use: Uint32Array, limit: number): Uint8Array {
  const lengths = new Uint8Array(use.length);
  const symbols = [...use.keys()].filter((symbol) => use[symbol]).sort((a, b) => use[a]! - use[b]! || a - b);
  const leaves = symbols.length;
  if (leaves < 2) {
    for (const symbol of symbols) lengths[symbol] = 1;
    return lengths;
  }

  // The tree: always join the two rarest. Joined nodes come up in order too, so two queues will do.
  const weight = symbols.map((symbol) => use[symbol]!), parent = new Uint16Array(leaves * 2);
  let leaf = 0, joined = leaves;
  const rarest = (): number => (leaf < leaves && (joined === weight.length || weight[leaf]! <= weight[joined]!) ? leaf++ : joined++);
  while (weight.length < leaves * 2 - 1) {
    const a = rarest(), b = rarest();
    parent[a] = parent[b] = weight.length;
    weight.push(weight[a]! + weight[b]!);
  }
  const depth = new Uint8Array(weight.length);
  const counts = new Uint16Array(limit + 1);
  for (let node = weight.length - 2; node >= 0; node--) {
    depth[node] = depth[parent[node]!]! + 1;
    if (node < leaves) counts[Math.min(depth[node]!, limit)]!++;
  }

  // Codes cut to the limit take more room than there is. Make some by moving a shorter one down, next to one of them.
  let room = 0;
  for (let length = 1; length <= limit; length++) room += counts[length]! << (limit - length);
  for (; room > 1 << limit; room--) {
    let length = limit - 1;
    while (!counts[length]) length--;
    counts[length]!--;
    counts[length + 1]! += 2;
    counts[limit]!--;
  }
  let at = 0;
  for (let length = limit; length; length--) for (let i = counts[length]!; i; i--) lengths[symbols[at++]!] = length;
  return lengths;
}

class BitWriter {
  #out: Uint8Array<ArrayBuffer>;
  #at = 0;
  #hold = 0;
  #bits = 0; // less than 16 between calls

  constructor(sourceLength: number) {
    this.#out = new Uint8Array((sourceLength >> 2) + 64);
  }

  // Up to 16 bits.
  write(value: number, count: number): void {
    this.#hold |= value << this.#bits;
    this.#bits += count;
    if (this.#bits < 16) return;
    if (this.#at + 2 > this.#out.length) this.#grow(2);
    this.#out[this.#at++] = this.#hold;
    this.#out[this.#at++] = this.#hold >>> 8;
    this.#hold >>>= 16;
    this.#bits -= 16;
  }

  // From the next whole byte on: the length twice, the second time inverted, then the bytes.
  stored(bytes: Uint8Array): void {
    this.#align();
    this.#grow(4 + bytes.length);
    const { length } = bytes;
    this.#out.set([length, length >> 8, ~length, ~length >> 8], this.#at);
    this.#out.set(bytes, this.#at + 4);
    this.#at += 4 + length;
  }

  finish(): Uint8Array<ArrayBuffer> {
    this.#align();
    return this.#out.slice(0, this.#at);
  }

  #align(): void {
    this.#grow(2);
    for (; this.#bits > 0; this.#bits -= 8, this.#hold >>>= 8) this.#out[this.#at++] = this.#hold;
    this.#bits = this.#hold = 0;
  }

  #grow(count: number): void {
    if (this.#at + count <= this.#out.length) return;
    const larger = new Uint8Array(Math.max(this.#out.length * 2, this.#at + count));
    larger.set(this.#out);
    this.#out = larger;
  }
}
