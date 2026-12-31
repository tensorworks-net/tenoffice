import { crc32 as nodeCrc32, constants, deflateRawSync, deflateSync, gzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { adler32, crc32 } from './checksum.ts';
import { codeLengths, deflate, Deflater, zlib } from './deflate.ts';
import { gunzip, inflate, Inflater, InflateError, unzlib } from './inflate.ts';

// The same numbers on every run.
let state = 1;
function next(): number {
  state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
  return (Math.imul(state ^ (state >>> 13), 0x297a2d39) >>> 0) / 2 ** 32;
}
const make = (length: number, byte: (i: number) => number) => Uint8Array.from({ length }, (_, i) => byte(i));
const bytes = (text: string) => new TextEncoder().encode(text);
const same = (a: Uint8Array, b: Uint8Array) => expect(Buffer.compare(a, b)).toBe(0); // toEqual takes its time

const together = (pieces: Iterable<Uint8Array>) => Buffer.concat(Array.from(pieces, (piece) => piece.slice()));

const samples: Record<string, Uint8Array> = {
  nothing: new Uint8Array(),
  'one byte': bytes('a'),
  text: bytes('to be or not to be, that is the question'),
  run: new Uint8Array(100_000).fill(7),
  noise: make(200_000, () => next() * 256),
  'a few symbols': make(100_000, () => next() * 3),
  'very uneven': make(300_000, () => Math.min(255, Math.floor(-Math.log2(next()) * 8))),
  sheet: bytes(Array.from({ length: 20_000 }, (_, i) => `<c r="A${i}" s="${i % 7}"><v>${Math.floor(next() * 1e6)}</v></c>`).join('')),
  'repeated far apart': make(140_000, (i) => (i % 32_768) * 31 >> 3),
};

for (const [name, data] of Object.entries(samples)) {
  test(`${name}: what is deflated inflates to the same, here and elsewhere`, () => {
    for (const [effort, level] of [['fast', 1], ['normal', 6]] as const) {
      const packed = deflate(data, effort);
      same(inflateRawSync(packed), data);
      same(inflate(packed), data);
      same(inflate(packed, data.length), data);
      expect(packed.length).toBeLessThan(deflateRawSync(data, { level }).length * 1.05 + 8);
    }
  });

  test(`${name}: what others deflate inflates`, () => {
    for (const strategy of [constants.Z_DEFAULT_STRATEGY, constants.Z_FIXED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE]) {
      for (const level of [0, 1, 9]) {
        const packed = deflateRawSync(data, { level, strategy });
        same(inflate(packed), data);
        same(together(new Inflater(packed, 0).pieces()), data);
      }
    }
  });
}

test('interleaved streams keep fixed and dynamic codes separate across block and piece boundaries', () => {
  const fixed = bytes('an entry in a slide'.repeat(10000)), dynamic = samples['sheet']!.subarray(0, 205000);
  const head = deflateRawSync(fixed, { strategy: constants.Z_FIXED, finishFlush: constants.Z_SYNC_FLUSH });
  const body = deflateRawSync(dynamic, { finishFlush: constants.Z_SYNC_FLUSH }), end = deflateRawSync(fixed, { strategy: constants.Z_FIXED });
  expect([head, body, end].map((part) => (part[0]! >> 1) & 3)).toEqual([1, 2, 1]);
  const packed = Buffer.concat([head, body, end]), expected = Buffer.concat([fixed, dynamic, fixed]);
  same(inflateRawSync(packed), expected);
  const paused = new Inflater(end, 0).pieces(), first = paused.next().value!.slice();
  same(together(new Inflater(packed, 0).pieces()), expected);
  same(Buffer.concat([first, together(paused)]), fixed);
  same(inflate(packed), expected);
});

test('matches in unaligned views may end at any byte of a word, including the last byte in the view', () => {
  const buffer = make(1024, (i) => i % 251);
  for (const offset of [1, 2, 3]) for (const length of [4, 5, 6, 7, 8, 13, 14, 15, 16, 249, 250]) {
    const view = buffer.subarray(offset, offset + 251 + length);
    for (const effort of ['normal', 'fast'] as const) {
      const packed = deflate(view, effort);
      same(inflateRawSync(packed), view);
      same(packed, deflate(view.slice(), effort));
      const different = buffer.subarray(offset, offset + 512).slice();
      different[251 + length] = different[251 + length]! ^ 1;
      same(inflateRawSync(deflate(different, effort)), different);
    }
  }
});

test('data in pieces is as small as at once, for what repeats is found across their borders', () => {
  const data = samples['sheet']!, deflater = new Deflater();
  for (let at = 0; at < data.length; at += 40_000) deflater.add(data.subarray(at, at + 40_000));
  const packed = deflater.finish();
  same(inflateRawSync(packed), data);
  expect(packed.length).toBeLessThan(deflate(data).length * 1.01);
  const small = new Deflater();
  for (let at = 0; at < 3000; at += 3) small.add(data.subarray(at, at + 3), 'fast');
  same(inflateRawSync(small.finish()), data.subarray(0, 3000));
});

test('a wrong size does no harm', () => {
  const packed = deflate(samples['sheet']!);
  for (const size of [0, 1, 5000, 1e12]) same(inflate(packed, size), samples['sheet']!);
});

test('data that is cut short or damaged is an error or something else, but never hangs', () => {
  const packed = deflate(samples['sheet']!.subarray(0, 5000));
  for (let end = 0; end < packed.length; end++) expect(() => inflate(packed.subarray(0, end))).toThrow(InflateError);
  for (let i = 0; i < packed.length * 8; i++) {
    const damaged = packed.slice();
    damaged[i >> 3]! ^= 1 << (i & 7);
    let whole: Uint8Array | undefined, inPieces: Uint8Array | undefined;
    try { whole = inflate(damaged); } catch (error) { expect(error).toBeInstanceOf(InflateError); }
    try { inPieces = together(new Inflater(damaged, 0).pieces()); } catch (error) { expect(error).toBeInstanceOf(InflateError); }
    expect(inPieces && Buffer.compare(inPieces, whole!)).toBe(whole && 0);
  }
});

test('of data that is cut off there is what was in it, and nothing after that', () => {
  const data = Uint8Array.from({ length: 3000 }, (_, i) => (i % 3 ? i % 50 : (i * i * 7919) >> 5)), packed = deflate(data);
  for (let cut = 0; cut < packed.length; cut += 11) {
    const some = new Inflater(packed.subarray(0, cut), 0).some(data.length);
    expect(some).toEqual(data.subarray(0, some.length));
  }
  expect(new Inflater(packed, 0).some(data.length)).toEqual(data);
});

test('zlib and gzip', () => {
  const data = samples['text']!;
  same(inflateSync(zlib(data)), data);
  same(unzlib(deflateSync(data)), data);
  same(gunzip(gzipSync(data)), data);
  expect(() => unzlib(data)).toThrow(InflateError);
  expect(() => gunzip(data)).toThrow(InflateError);
});

test('data that was flushed but never finished is whole if all has come that was announced', () => {
  const data = samples['text']!, flushed = deflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH });
  same(unzlib(flushed, data.length), data);
  expect(() => unzlib(flushed, data.length + 1)).toThrow(InflateError);
  expect(() => unzlib(flushed)).toThrow(InflateError);
});

test('checksums, whole and in parts', () => {
  expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
  expect(adler32(bytes('Wikipedia'))).toBe(0x11e60398);
  const data = samples['noise']!;
  expect(crc32(data)).toBe(nodeCrc32(data));
  expect(crc32(data.subarray(1001), crc32(data.subarray(0, 1001)))).toBe(crc32(data));
  expect(adler32(data.subarray(1001), adler32(data.subarray(0, 1001)))).toBe(adler32(data));
});

test('no code is longer than allowed, and the codes fill their space', () => {
  const fibonacci = [1, 1];
  while (fibonacci.length < 30) fibonacci.push(fibonacci.at(-1)! + fibonacci.at(-2)!);
  for (const limit of [7, 15]) {
    const lengths = codeLengths(Uint32Array.from(fibonacci.slice(0, limit * 2)), limit);
    expect(Math.max(...lengths)).toBe(limit);
    expect(lengths.reduce((sum, length) => sum + 2 ** -length, 0)).toBe(1);
  }
});
