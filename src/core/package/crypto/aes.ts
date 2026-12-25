// AES (FIPS 197) by itself and in chains of blocks (CBC). WebCrypto only does whole messages with padding, which the
// encryption of office files does not have. Each round of the cipher is four table lookups for each word.

interface Tables {
  readonly box: Uint8Array;      // the substitution, and its inverse
  readonly unbox: Uint8Array;
  readonly forward: Rotations;   // substitution and mixing of a column in one, for a byte in each place of it
  readonly backward: Rotations;
}
type Rotations = readonly [Int32Array, Int32Array, Int32Array, Int32Array];

let made: Tables | undefined;

function makeTables(): Tables {
  // Multiplication by 2 and by 3 in the field of 256 elements; the powers of 3 are all of them but zero.
  const double = (x: number): number => (x << 1) ^ (x & 0x80 ? 0x11b : 0);
  const power = new Uint8Array(256), log = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++, x ^= double(x)) { power[i] = x; log[x] = i; }
  const times = (a: number, b: number): number => (a && b ? power[(log[a]! + log[b]!) % 255]! : 0);

  const box = new Uint8Array(256), unbox = new Uint8Array(256), forward = new Int32Array(256), backward = new Int32Array(256);
  for (let x = 0; x < 256; x++) {
    const inverse = x ? power[(255 - log[x]!) % 255]! : 0, spread = inverse * 0x101;
    const y = (inverse ^ (spread >> 4) ^ (spread >> 5) ^ (spread >> 6) ^ (spread >> 7) ^ 0x63) & 255;
    box[x] = y;
    unbox[y] = x;
    forward[x] = (times(y, 2) << 24) | (y << 16) | (y << 8) | times(y, 3);
    backward[y] = (times(x, 14) << 24) | (times(x, 9) << 16) | (times(x, 13) << 8) | times(x, 11);
  }
  return { box, unbox, forward: rotations(forward), backward: rotations(backward) };
}

const turn = (word: number, bits: number): number => (word >>> bits) | (word << (32 - bits));

export class Aes {
  readonly #tables = (made ??= makeTables());
  readonly #encrypting: Int32Array; // the round keys
  readonly #decrypting: Int32Array;

  // A key of 16, 24 or 32 bytes.
  constructor(key: Uint8Array) {
    const { box, backward } = this.#tables, size = key.length >> 2, rounds = size + 6;
    const view = new DataView(key.buffer, key.byteOffset, key.length);
    const substitute = (x: number): number => (box[x >>> 24]! << 24) | (box[(x >>> 16) & 255]! << 16) | (box[(x >>> 8) & 255]! << 8) | box[x & 255]!;
    const words = new Int32Array((rounds + 1) * 4);
    for (let i = 0, constant = 1; i < words.length; i++) {
      if (i < size) { words[i] = view.getInt32(i * 4); continue; }
      let word = words[i - 1]!;
      if (i % size === 0) {
        word = substitute(turn(word, 24)) ^ (constant << 24);
        constant = (constant << 1) ^ (constant & 0x80 ? 0x11b : 0);
      } else if (size > 6 && i % size === 4) word = substitute(word);
      words[i] = words[i - size]! ^ word;
    }
    this.#encrypting = words;
    // For decrypting: the rounds the other way around, with the mixing of columns undone in all but the outer two.
    this.#decrypting = words.map((_, i) => {
      const word = words[(rounds - (i >> 2)) * 4 + (i & 3)]!;
      if (i < 4 || i >= rounds * 4) return word;
      const column = substitute(word);
      return backward[0][column >>> 24]! ^ backward[1][(column >>> 16) & 255]! ^ backward[2][(column >>> 8) & 255]! ^ backward[3][column & 255]!;
    });
  }

  // Whole blocks, each by itself (ECB). What is left over at the end is not touched.
  encrypt = (data: Uint8Array): Uint8Array<ArrayBuffer> => this.#run(data, true);
  decrypt = (data: Uint8Array): Uint8Array<ArrayBuffer> => this.#run(data, false);

  // Each block is mixed with the encrypted one before it (CBC), the first with `iv`.
  encryptChain = (data: Uint8Array, iv: Uint8Array): Uint8Array<ArrayBuffer> => this.#run(data, true, iv);
  decryptChain = (data: Uint8Array, iv: Uint8Array): Uint8Array<ArrayBuffer> => this.#run(data, false, iv);

  #run(data: Uint8Array, encrypt: boolean, iv?: Uint8Array): Uint8Array<ArrayBuffer> {
    const { box, unbox, forward, backward } = this.#tables;
    const last = encrypt ? box : unbox, [t0, t1, t2, t3] = encrypt ? forward : backward, keys = encrypt ? this.#encrypting : this.#decrypting;
    const end = keys.length - 4;
    const out = new Uint8Array(data), view = new DataView(out.buffer);
    const first = iv && new DataView(iv.buffer, iv.byteOffset);
    let m0 = 0, m1 = 0, m2 = 0, m3 = 0; // what the block is mixed with
    if (first) { m0 = first.getInt32(0); m1 = first.getInt32(4); m2 = first.getInt32(8); m3 = first.getInt32(12); }

    for (let at = 0; at + 16 <= out.length; at += 16) {
      const i0 = view.getInt32(at), i1 = view.getInt32(at + 4), i2 = view.getInt32(at + 8), i3 = view.getInt32(at + 12);
      let a = i0 ^ keys[0]!, b = i1 ^ keys[1]!, c = i2 ^ keys[2]!, d = i3 ^ keys[3]!;
      if (encrypt) { a ^= m0; b ^= m1; c ^= m2; d ^= m3; }
      // Decrypting shifts the rows the other way, which is the same as having the second and fourth word change places.
      if (!encrypt) [b, d] = [d, b];
      for (let round = 4; round < end; round += 4) {
        const w = t0[a >>> 24]! ^ t1[(b >>> 16) & 255]! ^ t2[(c >>> 8) & 255]! ^ t3[d & 255]! ^ keys[round]!;
        const x = t0[b >>> 24]! ^ t1[(c >>> 16) & 255]! ^ t2[(d >>> 8) & 255]! ^ t3[a & 255]! ^ keys[round + (encrypt ? 1 : 3)]!;
        const y = t0[c >>> 24]! ^ t1[(d >>> 16) & 255]! ^ t2[(a >>> 8) & 255]! ^ t3[b & 255]! ^ keys[round + 2]!;
        d = t0[d >>> 24]! ^ t1[(a >>> 16) & 255]! ^ t2[(b >>> 8) & 255]! ^ t3[c & 255]! ^ keys[round + (encrypt ? 3 : 1)]!;
        a = w; b = x; c = y;
      }
      const w = ((last[a >>> 24]! << 24) | (last[(b >>> 16) & 255]! << 16) | (last[(c >>> 8) & 255]! << 8) | last[d & 255]!) ^ keys[end]!;
      const x = ((last[b >>> 24]! << 24) | (last[(c >>> 16) & 255]! << 16) | (last[(d >>> 8) & 255]! << 8) | last[a & 255]!) ^ keys[end + (encrypt ? 1 : 3)]!;
      const y = ((last[c >>> 24]! << 24) | (last[(d >>> 16) & 255]! << 16) | (last[(a >>> 8) & 255]! << 8) | last[b & 255]!) ^ keys[end + 2]!;
      const z = ((last[d >>> 24]! << 24) | (last[(a >>> 16) & 255]! << 16) | (last[(b >>> 8) & 255]! << 8) | last[c & 255]!) ^ keys[end + (encrypt ? 3 : 1)]!;
      if (encrypt) {
        view.setInt32(at, w); view.setInt32(at + 4, x); view.setInt32(at + 8, y); view.setInt32(at + 12, z);
        if (iv) { m0 = w; m1 = x; m2 = y; m3 = z; }
      } else {
        view.setInt32(at, w ^ m0); view.setInt32(at + 4, z ^ m1); view.setInt32(at + 8, y ^ m2); view.setInt32(at + 12, x ^ m3);
        if (iv) { m0 = i0; m1 = i1; m2 = i2; m3 = i3; }
      }
    }
    return out;
  }
}

// The table for a byte in each of the four places of a word.
const rotations = (table: Int32Array): Rotations => [table, table.map((x) => turn(x, 8)), table.map((x) => turn(x, 16)), table.map((x) => turn(x, 24))];
