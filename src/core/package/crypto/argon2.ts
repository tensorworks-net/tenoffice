// Argon2id (RFC 9106), which LibreOffice makes keys with since version 24.8: it takes a lot of memory, so that guessing
// passwords is expensive. The hash inside it, BLAKE2b (RFC 7693), is only needed for a few kilobytes at the start and
// the end, so that is written plainly; `mix`, which does the work, is written for speed.
import { sha512Start } from './hash.ts';
import { concat, uint32 } from './password.ts';

export interface Argon2Options {
  readonly memory: number; // in kilobytes
  readonly passes: number;
  readonly lanes: number;
  readonly length: number; // of the key
}

// ---- BLAKE2b ----

const MASK = (1n << 64n) - 1n;
const ORDER = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
] as const;
// The columns, then the diagonals, of a square of sixteen numbers.
const LINES = [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15], [0, 5, 10, 15], [1, 6, 11, 12], [2, 7, 8, 13], [3, 4, 9, 14]] as const;

export function blake2b(data: Uint8Array, length: number): Uint8Array<ArrayBuffer> {
  const start = sha512Start(), initial = Array.from({ length: 8 }, (_, i) => (BigInt(start[i * 2]! >>> 0) << 32n) | BigInt(start[i * 2 + 1]! >>> 0));
  const state = initial.slice();
  state[0]! ^= 0x01010000n ^ BigInt(length);
  const blocks = Math.max(1, Math.ceil(data.length / 128)), padded = new Uint8Array(blocks * 128);
  padded.set(data);
  const view = new DataView(padded.buffer);
  const turn = (x: bigint, bits: bigint): bigint => (x >> bits) | ((x << (64n - bits)) & MASK);
  for (let block = 0; block < blocks; block++) {
    const words = Array.from({ length: 16 }, (_, i) => view.getBigUint64(block * 128 + i * 8, true));
    const v = [...state, ...initial];
    v[12]! ^= BigInt(Math.min((block + 1) * 128, data.length));
    if (block === blocks - 1) v[14]! ^= MASK;
    for (let round = 0; round < 12; round++) {
      LINES.forEach(([a, b, c, d], i) => {
        const order = ORDER[round % 10]!;
        for (const [word, first, second] of [[order[i * 2]!, 32n, 24n], [order[i * 2 + 1]!, 16n, 63n]] as const) {
          v[a] = (v[a]! + v[b]! + words[word]!) & MASK;
          v[d] = turn(v[d]! ^ v[a], first);
          v[c] = (v[c]! + v[d]) & MASK;
          v[b] = turn(v[b]! ^ v[c], second);
        }
      });
    }
    for (let i = 0; i < 8; i++) state[i]! ^= v[i]! ^ v[i + 8]!;
  }
  const out = new DataView(new ArrayBuffer(64));
  state.forEach((word, i) => out.setBigUint64(i * 8, word, true));
  return new Uint8Array(out.buffer).slice(0, length);
}

// Any number of bytes: all but the last 64 are the first halves of hashes that follow one from the other.
function longHash(data: Uint8Array, length: number): Uint8Array<ArrayBuffer> {
  if (length <= 64) return blake2b(concat(uint32(length), data), length);
  const out = new Uint8Array(length);
  let hash = blake2b(concat(uint32(length), data), 64), at = 0;
  for (; length - at > 64; at += 32) {
    out.set(hash.subarray(0, 32), at);
    hash = blake2b(hash, Math.min(64, length - at - 32));
  }
  out.set(hash, at);
  return out;
}

// ---- Argon2 ----

const BLOCK = 256;                         // 32-bit words: a kilobyte
const SLICES = 4;                          // of a pass. Lanes do not see each other's work until a slice is done
const VERSION = 0x13, ID = 2;

export function argon2id(password: Uint8Array, salt: Uint8Array, { memory, passes, lanes, length }: Argon2Options): Uint8Array<ArrayBuffer> {
  const segment = Math.floor(memory / (SLICES * lanes)), lane = segment * SLICES;
  const blocks = new Int32Array(lane * lanes * BLOCK), view = new DataView(blocks.buffer);
  const seed = blake2b(concat(...[lanes, length, memory, passes, VERSION, ID, password.length].map(uint32), password, uint32(salt.length), salt, uint32(0), uint32(0)), 64);
  for (let l = 0; l < lanes; l++) {
    for (let i = 0; i < 2; i++) {
      const bytes = new DataView(longHash(concat(seed, uint32(i), uint32(l)), BLOCK * 4).buffer);
      for (let word = 0; word < BLOCK; word++) blocks[(l * lane + i) * BLOCK + word] = bytes.getInt32(word * 4, true);
    }
  }

  const zero = new Int32Array(BLOCK), input = new Int32Array(BLOCK), addresses = new Int32Array(BLOCK);
  for (let pass = 0; pass < passes; pass++) {
    for (let slice = 0; slice < SLICES; slice++) {
      // Which block to mix in is at first a matter of position alone, so that timing says nothing of the password.
      const independent = pass === 0 && slice < SLICES / 2;
      for (let l = 0; l < lanes; l++) {
        input.fill(0);
        [pass, 0, l, 0, slice, 0, lane * lanes, 0, passes, 0, ID].forEach((value, i) => (input[i] = value));
        for (let i = pass === 0 && slice === 0 ? 2 : 0; i < segment; i++) {
          const column = slice * segment + i, at = (l * lane + column) * BLOCK, before = (l * lane + (column + lane - 1) % lane) * BLOCK;
          if (independent && (i % 128 === 0 || i === 2)) {
            if (i % 128 === 0 || input[12] === 0) input[12]!++;
            addresses.fill(0);
            mix(input, 0, zero, 0, addresses, 0, false);
            mix(addresses.slice(), 0, zero, 0, addresses, 0, false);
          }
          const low = (independent ? addresses[(i % 128) * 2]! : blocks[before]!) >>> 0, high = (independent ? addresses[(i % 128) * 2 + 1]! : blocks[before + 1]!) >>> 0;

          // From `high` the lane, from `low` one of the blocks that are finished, rather a recent one.
          const other = pass === 0 && slice === 0 ? l : high % lanes;
          const done = pass === 0 ? slice * segment : lane - segment;
          const choice = other === l ? done + i - 1 : done - (i === 0 ? 1 : 0);
          const square = Number((BigInt(low) * BigInt(low)) >> 32n);
          const back = choice - 1 - Number((BigInt(choice) * BigInt(square)) >> 32n);
          const start = pass === 0 ? 0 : ((slice + 1) * segment) % lane;
          mix(blocks, before, blocks, (other * lane + ((start + back) % lane)) * BLOCK, blocks, at, pass > 0);
        }
      }
    }
  }

  const last = new DataView(new ArrayBuffer(BLOCK * 4));
  for (let word = 0; word < BLOCK; word++) {
    let value = 0;
    for (let l = 1; l <= lanes; l++) value ^= view.getInt32(((l * lane - 1) * BLOCK + word) * 4, true);
    last.setInt32(word * 4, value, true);
  }
  return longHash(new Uint8Array(last.buffer), length);
}

const work = new Int32Array(BLOCK);

// Two blocks into one, over what was there or added to it.
function mix(x: Int32Array, xAt: number, y: Int32Array, yAt: number, out: Int32Array, outAt: number, add: boolean): void {
  for (let i = 0; i < BLOCK; i++) {
    const both = x[xAt + i]! ^ y[yAt + i]!;
    work[i] = both;
    out[outAt + i] = add ? out[outAt + i]! ^ both : both;
  }
  // The block is a square of 8 × 8 pairs of 64-bit numbers: first its rows are stirred, then its columns.
  for (let i = 0; i < BLOCK; i += 32) stir(i, i + 2, i + 4, i + 6, i + 8, i + 10, i + 12, i + 14, i + 16, i + 18, i + 20, i + 22, i + 24, i + 26, i + 28, i + 30);
  for (let i = 0; i < 32; i += 4) stir(i, i + 2, i + 32, i + 34, i + 64, i + 66, i + 96, i + 98, i + 128, i + 130, i + 160, i + 162, i + 192, i + 194, i + 224, i + 226);
  for (let i = 0; i < BLOCK; i++) out[outAt + i]! ^= work[i]!;
}

function stir(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number): void {
  quarter(a, e, i, m); quarter(b, f, j, n); quarter(c, g, k, o); quarter(d, h, l, p);
  quarter(a, f, k, p); quarter(b, g, l, m); quarter(c, h, i, n); quarter(d, e, j, o);
}

// The high 32 bits of a product.
function high(a: number, b: number): number {
  const al = a & 0xffff, ah = a >>> 16, bl = b & 0xffff, bh = b >>> 16;
  const middle = ah * bl + ((al * bl) >>> 16), other = al * bh + (middle & 0xffff);
  return ah * bh + (middle >>> 16) + (other >>> 16);
}

// BLAKE2b's step on four 64-bit numbers, low halves first, with twice the product of the low halves added each time.
function quarter(a: number, b: number, c: number, d: number): void {
  const w = work;
  let al = w[a]!, ah = w[a + 1]!, bl = w[b]!, bh = w[b + 1]!, cl = w[c]!, ch = w[c + 1]!, dl = w[d]!, dh = w[d + 1]!, xl = 0, xh = 0, low = 0;

  low = Math.imul(al, bl); xh = (high(al, bl) << 1) | (low >>> 31); xl = low << 1;
  low = (al >>> 0) + (bl >>> 0) + (xl >>> 0); ah = (ah + bh + xh + ((low / 2 ** 32) | 0)) | 0; al = low | 0;
  xl = dh ^ ah; dh = dl ^ al; dl = xl; // turned by 32
  low = Math.imul(cl, dl); xh = (high(cl, dl) << 1) | (low >>> 31); xl = low << 1;
  low = (cl >>> 0) + (dl >>> 0) + (xl >>> 0); ch = (ch + dh + xh + ((low / 2 ** 32) | 0)) | 0; cl = low | 0;
  xl = bl ^ cl; xh = bh ^ ch; bl = (xl >>> 24) | (xh << 8); bh = (xh >>> 24) | (xl << 8);

  low = Math.imul(al, bl); xh = (high(al, bl) << 1) | (low >>> 31); xl = low << 1;
  low = (al >>> 0) + (bl >>> 0) + (xl >>> 0); ah = (ah + bh + xh + ((low / 2 ** 32) | 0)) | 0; al = low | 0;
  xl = dl ^ al; xh = dh ^ ah; dl = (xl >>> 16) | (xh << 16); dh = (xh >>> 16) | (xl << 16);
  low = Math.imul(cl, dl); xh = (high(cl, dl) << 1) | (low >>> 31); xl = low << 1;
  low = (cl >>> 0) + (dl >>> 0) + (xl >>> 0); ch = (ch + dh + xh + ((low / 2 ** 32) | 0)) | 0; cl = low | 0;
  xl = bl ^ cl; xh = bh ^ ch; bl = (xl << 1) | (xh >>> 31); bh = (xh << 1) | (xl >>> 31);

  w[a] = al; w[a + 1] = ah; w[b] = bl; w[b + 1] = bh; w[c] = cl; w[c + 1] = ch; w[d] = dl; w[d + 1] = dh;
}
