// The hashes that passwords and keys go through in office files. WebCrypto has most of them, but only one asynchronous
// call at a time, and a password is hashed a hundred thousand times over.
//
// All of them cut the message into blocks, the last filled up with a one, zeros and the message's length, and stir one
// after the other into a state, which is the result. Constants are fractions of roots of the first primes and of sines,
// so they are computed when first needed.

export type HashName = 'MD5' | 'SHA1' | 'SHA256' | 'SHA384' | 'SHA512';
export type Hash = (data: Uint8Array) => Uint8Array<ArrayBuffer>;

interface Kind {
  readonly littleEndian?: boolean;
  readonly block?: 64 | 128;               // 128 for the two that work with 64-bit numbers
  readonly room?: number;                  // for the message in a last block, beside its length
}

type Stir = (state: Int32Array, view: DataView, at: number) => void;

function make(start: () => Int32Array, stir: Stir, size: number, { littleEndian = false, block = 64, room = block - block / 8 }: Kind = {}): Hash {
  const end = new Uint8Array(block * 2), endView = new DataView(end.buffer); // one for all messages: a password is a hundred thousand
  return (data) => {
    const { length } = data, state = start().slice(), rest = length % block, whole = length - rest;
    if (whole) {
      const view = new DataView(data.buffer, data.byteOffset, length);
      for (let at = 0; at < whole; at += block) stir(state, view, at);
    }
    const last = rest < room ? block : block * 2;
    for (let i = 0; i < rest; i++) end[i] = data[whole + i]!;
    end[rest] = 0x80;
    end.fill(0, rest + 1, last);
    endView.setUint32(last - (littleEndian ? 8 : 4), length << 3, littleEndian);
    endView.setUint32(last - (littleEndian ? 4 : 8), length / 2 ** 29, littleEndian);
    for (let at = 0; at < last; at += block) stir(state, endView, at);

    const out = new Uint8Array(size), outView = new DataView(out.buffer);
    for (let i = 0; i < size; i += 4) outView.setInt32(i, state[i / 4]!, littleEndian);
    return out;
  };
}

// ---- MD5 (RFC 1321) and SHA-1 (RFC 3174) ----

const START = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0);
const MD5_TURNS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_STEPS = [[1, 0], [5, 1], [3, 5], [7, 0]] as const; // which word each round takes: factor and start
const sines = once(() => Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32)));

function stirMd5(state: Int32Array, view: DataView, at: number): void {
  const constants = sines();
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!;
  for (let i = 0; i < 64; i++) {
    const round = i >> 4, [factor, first] = MD5_STEPS[round]!;
    const mixed = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
    const sum = (a + mixed + constants[i]! + view.getInt32(at + ((i * factor + first) & 15) * 4, true)) | 0, turn = MD5_TURNS[round * 4 + (i & 3)]!;
    a = d; d = c; c = b;
    b = (b + ((sum << turn) | (sum >>> (32 - turn)))) | 0;
  }
  state[0]! += a; state[1]! += b; state[2]! += c; state[3]! += d;
}

const sha1Words = new Int32Array(80);

function stirSha1(state: Int32Array, view: DataView, at: number): void {
  const w = sha1Words;
  for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
  for (let i = 16; i < 80; i++) {
    const x = w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!;
    w[i] = (x << 1) | (x >>> 31);
  }
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!, e = state[4]!;
  for (let i = 0; i < 80; i++) {
    const mixed = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & d) | (c & d)) - 0x70e44324 : (b ^ c ^ d) - 0x359d3e2a;
    const next = (((a << 5) | (a >>> 27)) + mixed + e + w[i]!) | 0;
    e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = next;
  }
  state[0]! += a; state[1]! += b; state[2]! += c; state[3]! += d; state[4]! += e;
}

// ---- SHA-2 (RFC 6234) ----

// The first 64 bits behind the point of the square roots and of the cube roots of primes, as pairs of 32 bits.
const roots = once(() => {
  const primes: bigint[] = [];
  for (let n = 2n; primes.length < 80; n++) if (primes.every((prime) => n % prime)) primes.push(n);
  const root = (power: bigint) => (prime: bigint): bigint => {
    const goal = prime << (64n * power);
    let low = 0n, high = 1n << 70n;
    while (high - low > 1n) {
      const middle = (low + high) >> 1n;
      if (middle ** power <= goal) low = middle; else high = middle;
    }
    return low;
  };
  const pairs = (numbers: bigint[]): Int32Array => Int32Array.from(numbers.flatMap((n) => [Number(BigInt.asIntN(32, n >> 32n)), Number(BigInt.asIntN(32, n))]));
  return { square: pairs(primes.slice(0, 16).map(root(2n))), cube: pairs(primes.map(root(3n))) };
});
const highHalves = (pairs: Int32Array): Int32Array => pairs.filter((_, i) => i % 2 === 0);

export const sha512Start = once(() => roots().square.slice(0, 16));
const sha384Start = once(() => roots().square.slice(16));
const sha256Start = once(() => highHalves(sha512Start()));
const sha256Constants = once(() => highHalves(roots().cube).slice(0, 64));

const sha256Words = new Int32Array(64);

function stirSha256(state: Int32Array, view: DataView, at: number): void {
  const w = sha256Words, constants = sha256Constants();
  for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!, y = w[i - 2]!;
    w[i] = w[i - 16]! + w[i - 7]! + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10));
  }
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!, e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!;
  for (let i = 0; i < 64; i++) {
    const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + constants[i]! + w[i]!) | 0;
    const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  [a, b, c, d, e, f, g, h].forEach((value, i) => (state[i]! += value));
}

// 64-bit numbers are pairs: `h` the high half, `l` the low one. Low halves are added as numbers, so that what goes
// beyond 32 bits can be carried over.
const sha512Words = new Int32Array(160);

function stirSha512(state: Int32Array, view: DataView, at: number): void {
  const w = sha512Words, constants = roots().cube;
  for (let i = 0; i < 32; i++) w[i] = view.getInt32(at + i * 4);
  for (let i = 32; i < 160; i += 2) {
    const xh = w[i - 30]!, xl = w[i - 29]!, yh = w[i - 4]!, yl = w[i - 3]!;
    const low = (w[i - 31]! >>> 0) + (w[i - 13]! >>> 0)
      + ((((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25))) >>> 0)
      + ((((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26))) >>> 0);
    w[i + 1] = low;
    w[i] = w[i - 32]! + w[i - 14]!
      + (((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7))
      + (((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6)) + ((low / 2 ** 32) | 0);
  }
  let ah = state[0]!, al = state[1]!, bh = state[2]!, bl = state[3]!, ch = state[4]!, cl = state[5]!, dh = state[6]!, dl = state[7]!;
  let eh = state[8]!, el = state[9]!, fh = state[10]!, fl = state[11]!, gh = state[12]!, gl = state[13]!, hh = state[14]!, hl = state[15]!;
  for (let i = 0; i < 160; i += 2) {
    const low1 = (hl >>> 0) + (constants[i + 1]! >>> 0) + (w[i + 1]! >>> 0) + (((el & fl) ^ (~el & gl)) >>> 0)
      + ((((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23))) >>> 0);
    const high1 = (hh + constants[i]! + w[i]! + ((eh & fh) ^ (~eh & gh))
      + (((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23))) + ((low1 / 2 ** 32) | 0)) | 0;
    const low2 = (((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0)
      + ((((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25))) >>> 0);
    const high2 = (((ah & bh) ^ (ah & ch) ^ (bh & ch)) + (((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25))) + ((low2 / 2 ** 32) | 0)) | 0;
    hh = gh; hl = gl; gh = fh; gl = fl; fh = eh; fl = el;
    let low = (dl >>> 0) + (low1 >>> 0);
    el = low | 0;
    eh = (dh + high1 + ((low / 2 ** 32) | 0)) | 0;
    dh = ch; dl = cl; ch = bh; cl = bl; bh = ah; bl = al;
    low = (low1 >>> 0) + (low2 >>> 0);
    al = low | 0;
    ah = (high1 + high2 + ((low / 2 ** 32) | 0)) | 0;
  }
  add64(state, 0, ah, al); add64(state, 2, bh, bl); add64(state, 4, ch, cl); add64(state, 6, dh, dl);
  add64(state, 8, eh, el); add64(state, 10, fh, fl); add64(state, 12, gh, gl); add64(state, 14, hh, hl);
}

function add64(state: Int32Array, at: number, high: number, low: number): void {
  const sum = (state[at + 1]! >>> 0) + (low >>> 0);
  state[at + 1] = sum;
  state[at]! += high + ((sum / 2 ** 32) | 0);
}

function once<T>(compute: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= compute());
}

export const md5 = make(once(() => START.slice(0, 4)), stirMd5, 16, { littleEndian: true });
export const sha1 = make(() => START, stirSha1, 20);
export const staroffice = make(() => START, stirSha1, 20, { room: 52 }); // SHA-1 as OpenOffice had it wrong for years
export const sha256 = make(sha256Start, stirSha256, 32);
export const sha384 = make(sha384Start, stirSha512, 48, { block: 128 });
export const sha512 = make(sha512Start, stirSha512, 64, { block: 128 });

export const hashes: Readonly<Record<HashName, Hash>> = { MD5: md5, SHA1: sha1, SHA256: sha256, SHA384: sha384, SHA512: sha512 };
