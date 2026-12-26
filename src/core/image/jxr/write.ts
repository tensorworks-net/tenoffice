// Writes pixels as a JPEG XR picture (ITU-T T.832), as good as the ones that Office writes. That is the only kind of picture that Office takes
// as the original of a corrected one.
import type { Raster } from '../raster.ts';
import { Bands } from './bands.ts';
import { BitWriter } from './bits.ts';
import { COLOR_444, GRAY, newMacroblock, type Format } from './format.ts';
import { DOWN, expectHighs, highsAlong, Lows } from './predict.ts';
import { stepOf } from './steps.ts';
import { toCoefficients } from './transform.ts';

// How coarse averages, lows and highs are, for brightness and for color: what Office takes.
interface Quality {
  readonly averages: readonly number[];
  readonly lows: readonly number[];
  readonly highs: readonly number[];
}
const COLORS: Quality = { averages: [16, 27, 27], lows: [16, 36, 36], highs: [24, 42, 42] };
const ALPHA: Quality = { averages: [16], lows: [16], highs: [24] };

const BYTE = 1, LONG = 4, FLOAT = 11;
const KINDS = { opaque: 0x0c, transparent: 0x0f }; // the end of the ids of pixels with 3 and with 4 bytes
const KIND = [0x24, 0xc3, 0xdd, 0x6f, 0x03, 0x4e, 0xfe, 0x4b, 0xb1, 0x85, 0x3d, 0x77, 0x76, 0x8d, 0xc9];

// `dpi` is for programs that ask how large it is.
export function writeJxr(raster: Raster, dpi = 96): Uint8Array<ArrayBuffer> {
  const { width, height, data } = raster, hasAlpha = data.some((value, i) => (i & 3) === 3 && value < 255);
  const picture = writePicture(raster, { kind: COLOR_444, components: 3 }, COLORS, colorsOf);
  const alpha = hasAlpha ? writePicture(raster, { kind: GRAY, components: 1 }, ALPHA, (at, to) => { to[0] = (data[at + 3]! - 128) * 8; }) : undefined;

  const tags: (readonly [tag: number, type: number, count: number, value: number])[] = [
    [0xbc01, BYTE, 16, 0], [0xbc02, LONG, 1, 0], [0xbc04, LONG, 1, 0], [0xbc80, LONG, 1, width], [0xbc81, LONG, 1, height], [0xbc82, FLOAT, 1, dpi], [0xbc83, FLOAT, 1, dpi],
  ];
  const kindAt = 8 + 2 + 12 * (tags.length + (alpha ? 4 : 2)) + 4, start = kindAt + 16, alphaAt = start + picture.length + (picture.length & 1);
  tags.push([0xbcc0, LONG, 1, start], [0xbcc1, LONG, 1, picture.length]);
  if (alpha) tags.push([0xbcc2, LONG, 1, alphaAt], [0xbcc3, LONG, 1, alpha.length]);

  const file = new Uint8Array(alpha ? alphaAt + alpha.length : start + picture.length), view = new DataView(file.buffer);
  file.set([0x49, 0x49, 0xbc, 1, 8, 0, 0, 0, tags.length, 0]);
  tags.forEach(([tag, type, count, value], i) => {
    const at = 10 + 12 * i;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === FLOAT) view.setFloat32(at + 8, value, true);
    else view.setUint32(at + 8, type === BYTE ? kindAt : value, true);
  });
  file.set([...KIND, alpha ? KINDS.transparent : KINDS.opaque], kindAt);
  file.set(picture, start);
  if (alpha) file.set(alpha, alphaAt);
  return file;

  function colorsOf(at: number, to: Int32Array): void {
    const red = (data[at]! - 128) * 8, green = (data[at + 1]! - 128) * 8, blue = (data[at + 2]! - 128) * 8;
    const v = blue - red, turned = red - green + ((v + 1) >> 1);
    to[0] = green + (turned >> 1);
    to[1] = -turned;
    to[2] = v;
  }
}

// One tile with all bands together, nothing smoothed. `values` gives what the components are for the pixel at a byte.
function writePicture({ width, height }: Raster, format: Format, quality: Quality, values: (at: number, to: Int32Array) => void): Uint8Array {
  const columns = Math.ceil(width / 16), rows = Math.ceil(height / 16), { components } = format, bits = new BitWriter();
  writeHeader(bits, width, height, format, quality);
  bits.bits(24, 1);
  bits.bits(8, 0);

  const wide = 16 * columns, tall = 16 * rows, pixel = new Int32Array(components);
  const planes = Array.from({ length: components }, () => new Int32Array(wide * tall));
  for (let y = 0; y < tall; y++) {
    for (let x = 0; x < wide; x++) {
      values(4 * (Math.min(y, height - 1) * width + Math.min(x, width - 1)), pixel);
      for (let c = 0; c < components; c++) planes[c]![y * wide + x] = pixel[c]!;
    }
  }
  planes.forEach((samples, c) => {
    for (let y = 0; y < tall; y += 4) for (let x = 0; x < wide; x += 4) toCoefficients(samples, y * wide + x, 1, wide);
    if (c) for (let y = 0; y < tall; y += 4) for (let x = 0; x < wide; x += 4) samples[y * wide + x]! >>= 1; // colors have a bit more than brightness
    for (let y = 0; y < tall; y += 16) for (let x = 0; x < wide; x += 16) toCoefficients(samples, y * wide + x, 4, 4 * wide);
  });

  const steps = (qualities: readonly number[], isLow: boolean): number[] => qualities.map((one, c) => stepOf(one, true, !isLow || c === 0));
  const averageSteps = steps(quality.averages, true), lowSteps = steps(quality.lows, true), highSteps = steps(quality.highs, false);
  const coded = new Bands(format), expected = new Lows(format, columns, rows), { lows, highs } = newMacroblock(format);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      for (let c = 0; c < components; c++) {
        for (let block = 0; block < 16; block++) {
          const at = 16 * (row * wide + column) + 4 * ((block >> 2) * wide + (block & 3)), samples = planes[c]!;
          lows[16 * c + block] = rounded(samples[at]!, block ? lowSteps[c]! : averageSteps[c]!);
          for (let i = 1; i < 16; i++) highs[256 * c + 16 * block + i] = rounded(samples[at + (i & 3) + (i >> 2) * wide]!, highSteps[c]!);
        }
      }
      const place = { column, row, columns }, along = highsAlong(format, lows);
      expected.expect(lows, column, row, 0, column > 0, row > 0, -1);
      expectHighs(format, highs, along, -1);
      coded.averages(bits, lows, place);
      coded.lows(bits, lows, place);
      coded.highs(bits, bits, 0, highs, along === DOWN, place);
    }
  }
  return bits.done();
}

const rounded = (value: number, step: number): number => {
  const size = Math.floor((Math.abs(value) + (step >> 1)) / step);
  return value < 0 ? -size : size;
};

// See header.ts for what the numbers mean.
function writeHeader(bits: BitWriter, width: number, height: number, { kind, components }: Format, quality: Quality): void {
  for (const letter of 'WMPHOTO\0') bits.bits(8, letter.charCodeAt(0));
  const isShort = width <= 65536 && height <= 65536, size = isShort ? 16 : 32;
  bits.bits(4, 1);
  bits.bits(4, 1);                         // soft tiles
  bits.bits(8, 0);                         // one tile, bands together, not turned, no list of tiles, no overlap
  bits.bits(8, isShort ? 0xc0 : 0x40);     // long numbers, no margins, all lowest bits, transparency elsewhere
  bits.bits(4, kind === GRAY ? 0 : 7);     // gray or RGB
  bits.bits(4, 1);                         // of 8 bits
  bits.bits(size, width - 1);
  bits.bits(size, height - 1);

  bits.bits(3, kind);
  bits.bits(1, 1);                         // scaled
  bits.bits(4, 0);                         // all bands
  if (kind === COLOR_444) bits.bits(8, 0);
  for (const [i, qualities] of [quality.averages, quality.lows, quality.highs].entries()) {
    if (i) bits.bits(1, 0);
    bits.bits(1, 1);                       // the same for all tiles
    if (components > 1) bits.bits(2, 2);   // each component its own
    for (const one of qualities) bits.bits(8, one);
  }
  bits.align();
  bits.bits(16, 4);                        // what a reader has to be capable of: the main profile, any size
  bits.bits(8, 66);
  bits.bits(8, 128);
  bits.bits(16, 1);
}
