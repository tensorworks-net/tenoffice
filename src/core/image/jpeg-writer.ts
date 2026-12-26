// Writes a JPEG file (ISO/IEC 10918-1, baseline), for browsers do it only while the code waits, not at once, and Node not at all.
// The colors are kept at half the size, as cameras do, unless the quality is so high that this would show.
import { concat } from '../package/bytes.ts';
import type { Raster } from './raster.ts';

export interface JpegOptions {
  readonly quality?: number;               // 0–1, default 0.9
  readonly density?: number;               // pixels to the inch, to be noted in it
}

const WHOLE_COLORS = 0.93;                 // from this quality on
const MOST_ACROSS = 65535;

// What is transparent becomes white.
export function encodeJpeg({ width, height, data }: Raster, { quality = 0.9, density }: JpegOptions = {}): Uint8Array<ArrayBuffer> {
  if (width > MOST_ACROSS || height > MOST_ACROSS) throw new RangeError('A JPEG has at most 65,535 pixels in a row');
  const percent = Math.min(100, Math.max(1, Math.round(quality * 100))), scale = percent < 50 ? 50 / percent : 2 - percent / 50;
  const tables = [LUMINANCE, CHROMINANCE].map((table) => table.map((value) => Math.min(255, Math.max(1, Math.floor(value * scale + 0.5)))));
  const divisors = tables.map((table) => Float64Array.from(table, (_, i) => 1 / (table[i]! * 8 * STEPS[i >> 3]! * STEPS[i & 7]!)));
  const step = quality < WHOLE_COLORS ? 2 : 1, out = new Bits(), last = [0, 0, 0], unit = 8 * step;
  const planes = [new Float64Array(unit * unit), new Float64Array(unit * unit), new Float64Array(unit * unit)] as const, block = new Float64Array(64);

  for (let top = 0; top < height; top += unit) for (let left = 0; left < width; left += unit) {
    toPlanes(data, width, height, left, top, unit, planes);
    for (let y = 0; y < unit; y += 8) for (let x = 0; x < unit; x += 8) {
      for (let i = 0; i < 64; i++) block[i] = planes[0][(y + (i >> 3)) * unit + x + (i & 7)]!;
      last[0] = writeBlock(block, divisors[0]!, last[0]!, 0, out);
    }
    for (const plane of [1, 2] as const) {
      halve(planes[plane], step, block);
      last[plane] = writeBlock(block, divisors[1]!, last[plane]!, 1, out);
    }
  }

  const dots = Math.min(MOST_ACROSS, Math.round(density ?? 0));
  return concat([
    Uint8Array.of(0xff, 0xd8),
    segment(0xe0, [...latin('JFIF\0'), 1, 1, dots ? 1 : 0, ...uint16(dots || 1), ...uint16(dots || 1), 0, 0]),
    segment(0xdb, tables.flatMap((table, i) => [i, ...ZIGZAG.map((at) => table[at]!)])),
    segment(0xc0, [8, ...uint16(height), ...uint16(width), 3, 1, step * 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]),
    segment(0xc4, HUFFMAN.flatMap(({ kind, counts, values }) => [kind, ...counts, ...values])),
    segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]),
    out.finish(),
    Uint8Array.of(0xff, 0xd9),
  ]);
}

const uint16 = (value: number): number[] => [value >> 8, value & 255];
const latin = (text: string): number[] => Array.from(text, (letter) => letter.charCodeAt(0));
const segment = (marker: number, body: readonly number[]): Uint8Array => Uint8Array.of(0xff, marker, ...uint16(body.length + 2), ...body);

// Brightness and two differences of color, all around 0. Beyond the edges the last pixels go on.
function toPlanes(data: Uint8Array | Uint8ClampedArray, width: number, height: number, left: number, top: number, unit: number, [light, blue, red]: readonly [Float64Array, Float64Array, Float64Array]): void {
  for (let y = 0, to = 0; y < unit; y++) {
    const row = Math.min(height - 1, top + y) * width;
    for (let x = 0; x < unit; x++, to++) {
      const at = (row + (left + x < width ? left + x : width - 1)) * 4, alpha = data[at + 3]!;
      let r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
      if (alpha !== 255) {
        const part = alpha / 255, paper = 255 - alpha;
        r = r * part + paper;
        g = g * part + paper;
        b = b * part + paper;
      }
      light[to] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
      blue[to] = -0.168736 * r - 0.331264 * g + 0.5 * b;
      red[to] = 0.5 * r - 0.418688 * g - 0.081312 * b;
    }
  }
}

function halve(plane: Float64Array, step: number, block: Float64Array): void {
  if (step === 1) return block.set(plane);
  for (let i = 0; i < 64; i++) {
    const at = (i >> 3) * 32 + (i & 7) * 2;
    block[i] = (plane[at]! + plane[at + 1]! + plane[at + 16]! + plane[at + 17]!) / 4;
  }
}

// ---- a block of 8 by 8 ----

// As waves instead of pixels, by the way of Arai, Agui and Nakajima, which leaves out factors (STEPS) that go into the divisors.
const STEPS = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379];

function transform(block: Float64Array, start: number, step: number): void {
  const i1 = start + step, i2 = i1 + step, i3 = i2 + step, i4 = i3 + step, i5 = i4 + step, i6 = i5 + step, i7 = i6 + step;
  const s07 = block[start]! + block[i7]!, d07 = block[start]! - block[i7]!, s16 = block[i1]! + block[i6]!, d16 = block[i1]! - block[i6]!;
  const s25 = block[i2]! + block[i5]!, d25 = block[i2]! - block[i5]!, s34 = block[i3]! + block[i4]!, d34 = block[i3]! - block[i4]!;
  const even = s07 + s34, evenRest = s07 - s34, odd = s16 + s25, turned = (s16 - s25 + evenRest) * 0.707106781;
  block[start] = even + odd;
  block[i4] = even - odd;
  block[i2] = evenRest + turned;
  block[i6] = evenRest - turned;
  const a = d34 + d25, b = d25 + d16, c = d16 + d07, z5 = (a - c) * 0.382683433, z2 = 0.5411961 * a + z5, z4 = 1.306562965 * c + z5, z3 = b * 0.707106781;
  block[i5] = d07 - z3 + z2;
  block[i3] = d07 - z3 - z2;
  block[i1] = d07 + z3 + z4;
  block[i7] = d07 + z3 - z4;
}

// Gives its average, for the next one of its kind is written as the difference from that.
function writeBlock(block: Float64Array, divisors: Float64Array, before: number, kind: 0 | 1, out: Bits): number {
  for (let i = 0; i < 8; i++) transform(block, i * 8, 1);
  for (let i = 0; i < 8; i++) transform(block, i, 8);
  const [ofAverage, ofRest] = CODES[kind]!, average = Math.round(block[0]! * divisors[0]!);
  out.value(ofAverage, 0, average - before);
  let zeros = 0;
  for (let i = 1; i < 64; i++) {
    const at = ZIGZAG[i]!, exact = block[at]! * divisors[at]!;
    if (exact < 0.5 && exact >= -0.5) { zeros++; continue; } // most of them
    const value = Math.round(exact);
    for (; zeros > 15; zeros -= 16) out.code(ofRest, 0xf0);
    out.value(ofRest, zeros, value);
    zeros = 0;
  }
  if (zeros) out.code(ofRest, 0);
  return average;
}

// ---- bits ----

type Codes = { readonly code: Uint16Array; readonly length: Uint8Array };

class Bits {
  #data = new Uint8Array(1 << 16);
  #length = 0;
  #waiting = 0;                            // less than a byte
  #count = 0;

  code({ code, length }: Codes, symbol: number): void { this.#add(code[symbol]!, length[symbol]!); }

  // How many zeros come before it and how many bits it has, and then these. A negative one is written less by one.
  value(codes: Codes, zeros: number, value: number): void {
    const size = 32 - Math.clz32(Math.abs(value));
    this.code(codes, (zeros << 4) | size);
    if (size) this.#add(value < 0 ? value + (1 << size) - 1 : value, size);
  }

  #add(value: number, count: number): void {
    this.#waiting = (this.#waiting << count) | value;
    for (this.#count += count; this.#count >= 8; this.#count -= 8) this.#byte((this.#waiting >> (this.#count - 8)) & 255);
    this.#waiting &= (1 << this.#count) - 1;
  }

  #byte(value: number): void {
    if (this.#length + 2 > this.#data.length) {
      const larger = new Uint8Array(this.#data.length * 2);
      larger.set(this.#data);
      this.#data = larger;
    }
    this.#data[this.#length++] = value;
    if (value === 255) this.#data[this.#length++] = 0; // or it would be a marker
  }

  finish(): Uint8Array {
    if (this.#count) this.#add((1 << (8 - this.#count)) - 1, 8 - this.#count);
    return this.#data.subarray(0, this.#length);
  }
}

// ---- tables that the standard suggests (annex K) ----

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const LUMINANCE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMINANCE = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...Array.from({ length: 32 }, () => 99),
];

const bytesOf = (hex: string): number[] => hex.match(/../g)!.map((byte) => parseInt(byte, 16));
const HUFFMAN = [
  { kind: 0x00, counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], values: bytesOf('000102030405060708090a0b') },
  { kind: 0x10, counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], values: bytesOf(
    '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a'
    + '636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4'
    + 'e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa') },
  { kind: 0x01, counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], values: bytesOf('000102030405060708090a0b') },
  { kind: 0x11, counts: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], values: bytesOf(
    '0001020311040521310612415107617113223281081442'
    + '91a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a'
    + '92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa') },
];

// The codes of each length count up from where the shorter ones ended.
function codesOf({ counts, values }: (typeof HUFFMAN)[number]): Codes {
  const code = new Uint16Array(256), length = new Uint8Array(256);
  let next = 0, at = 0;
  for (const [i, count] of counts.entries()) {
    for (let k = 0; k < count; k++, at++) {
      code[values[at]!] = next++;
      length[values[at]!] = i + 1;
    }
    next <<= 1;
  }
  return { code, length };
}
const CODES = [[codesOf(HUFFMAN[0]!), codesOf(HUFFMAN[1]!)], [codesOf(HUFFMAN[2]!), codesOf(HUFFMAN[3]!)]] as const;
