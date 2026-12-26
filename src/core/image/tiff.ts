// TIFF pictures, to pixels. A file is a list of tags, one of which says where the strips or tiles are that the picture
// is cut into; each is compressed on its own.
import { fromLight } from '../color.ts';
import type { Media } from '../document/document.ts';
import { rectPath, type Item } from '../paint/scene.ts';
import { InflateError, unzlibSome } from '../package/inflate.ts';
import { decodeFax } from './fax.ts';
import { checkSize, createRaster, turnRaster, type Raster } from './raster.ts';
import { Recorder, type RawPicture } from './recorder.ts';
import { atOnce, type Steps } from './slices.ts';
import { readDirectory, resolutionOf, type Directory } from './tiff-directory.ts';
import { tiffJpeg, type Piece } from './tiff-jpeg.ts';
import { lzw, packBits } from './unpack.ts';

// Tags.
const SUBFILE = 254, WIDTH = 256, HEIGHT = 257, DEPTH = 258, COMPRESSION = 259, PHOTOMETRIC = 262, FILL_ORDER = 266, STRIPS = 273, SAMPLES = 277,
  ROWS_PER_STRIP = 278, STRIP_LENGTHS = 279, PLANES = 284, FAX_OPTIONS = 292, PREDICTOR = 317, COLORS = 320, TILE_WIDTH = 322, TILE_HEIGHT = 323, TILES = 324,
  TILE_LENGTHS = 325, EXTRA = 338, FORMAT = 339, SUBSAMPLING = 530;

export interface Layout {
  readonly width: number;
  readonly height: number;
  readonly depth: number;                  // bits of a sample
  readonly samples: number;                // in a pixel
  readonly photometric: number;
  readonly compression: number;
  readonly separate: boolean;              // a plane for every sample
  readonly blocks: readonly Block[];
}

// A strip or a tile. Tiles are all of the same size, also where they reach over the edge.
export interface Block {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly data: readonly Uint8Array[];    // one for each plane
}

// Pixels, or a JPEG if that is what is inside, or a drawing of several.
export const readTiff = (data: Uint8Array): Raster | Media | RawPicture => atOnce(tiffSteps(data));

export function* tiffSteps(data: Uint8Array): Steps<Raster | Media | RawPicture> {
  const directory = mainDirectory(data), layout = readLayout(data, directory);
  if (layout.compression === 6 || layout.compression === 7) {
    const pieces = tiffJpeg(data, directory, layout);
    return pieces.length === 1 ? pieces[0]!.jpeg : mosaic(layout, pieces);
  }
  return turnRaster(yield* decode(layout, directory, data[0] === 0x49), resolutionOf(directory).orientation ?? 1);
}

// The first that is not a small copy of another.
function mainDirectory(data: Uint8Array): Directory {
  const first = readDirectory(data);
  for (let directory = first, i = 0; i < 100; i++) {
    if (!(directory.value(SUBFILE, 0) & 1) && directory.value(WIDTH, 0)) return directory;
    if (!directory.next) break;
    directory = readDirectory(data, directory.next);
  }
  return first;
}

function readLayout(data: Uint8Array, directory: Directory): Layout {
  const width = directory.value(WIDTH, 0), height = directory.value(HEIGHT, 0), samples = directory.value(SAMPLES, 1);
  checkSize(width, height);
  const separate = directory.value(PLANES, 1) === 2, tiled = directory.values(TILES).length > 0;
  const across = tiled ? directory.value(TILE_WIDTH, width) : width, down = tiled ? directory.value(TILE_HEIGHT, height) : Math.min(height, directory.value(ROWS_PER_STRIP, height) || height);
  checkSize(across, down);
  checkSize(across * Math.ceil(width / across), down * Math.ceil(height / down)); // tiles can be 1 wide, and each higher than all of the picture
  const offsets = directory.values(tiled ? TILES : STRIPS), lengths = directory.values(tiled ? TILE_LENGTHS : STRIP_LENGTHS);
  // Without a length, or with one of 0, a block goes on to the next one or the end.
  const part = (i: number): Uint8Array => {
    const from = offsets[i] ?? data.length;
    return data.subarray(from, lengths[i] ? from + lengths[i] : offsets[i + 1]! > from ? offsets[i + 1] : data.length);
  };
  const columns = Math.ceil(width / across), inPlane = Math.min(offsets.length, columns * Math.ceil(height / down));
  const blocks = Array.from({ length: inPlane }, (_, i): Block => {
    const y = Math.floor(i / columns) * down;
    return {
      x: (i % columns) * across, y, width: across, height: tiled ? down : Math.min(down, height - y),
      data: separate ? Array.from({ length: Math.min(samples, 5) }, (_, plane) => part(plane * inPlane + i)) : [part(i)],
    };
  });
  return {
    width, height, samples, separate, blocks,
    depth: directory.value(DEPTH, 1), compression: directory.value(COMPRESSION, 1), photometric: directory.value(PHOTOMETRIC, samples > 2 ? 2 : 1),
  };
}

function mosaic({ width, height }: Layout, pieces: readonly Piece[]): RawPicture {
  const recorder = new Recorder(), edge = [{ path: rectPath({ x: 0, y: 0, width, height }), rule: 'nonzero' as const }];
  for (const { jpeg, block } of pieces) {
    const { x, y, width, height } = block;
    recorder.add({ type: 'image', image: recorder.keep(jpeg), bounds: { x, y, width, height } } satisfies Item, edge);
  }
  return recorder.finish(width, height);
}

// ---- unpacking ----

type Unpack = (data: Uint8Array, length: number, fax: { columns: number; rows: number; options: number }) => Uint8Array;

const COMPRESSIONS: Readonly<Record<number, Unpack>> = {
  1: (data) => data,
  2: (data, _, { columns, rows }) => decodeFax(data, { columns, rows, scheme: 'rows' }),
  3: (data, _, { columns, rows, options }) => decodeFax(data, { columns, rows, scheme: options & 1 ? 'g3-mixed' : 'g3' }),
  4: (data, _, { columns, rows }) => decodeFax(data, { columns, rows, scheme: 'g4' }),
  5: lzw,
  8: unzlibSome,
  32946: unzlibSome,
  32773: (data, length) => packBits(data, length),
};

const MIRRORED = Uint8Array.from({ length: 256 }, (_, byte) => [0, 1, 2, 3, 4, 5, 6, 7].reduce((mirrored, bit) => mirrored | (((byte >> bit) & 1) << (7 - bit)), 0));

function* decode(layout: Layout, directory: Directory, littleEndian: boolean): Steps<Raster> {
  const { width, height, depth, samples, compression, separate, blocks } = layout;
  const unpack = COMPRESSIONS[compression];
  if (!unpack || !((depth >= 1 && depth <= 16) || depth === 32) || samples > 64) throw new RangeError(`TIFF compression ${compression}, ${depth} bits`);
  const paint = painter(layout, directory), raster = createRaster(width, height), indexed = layout.photometric === PALETTE;
  const together = separate ? 1 : samples; // how many samples are side by side
  const options = directory.value(FAX_OPTIONS, 0), differences = directory.value(PREDICTOR, 1) === 2, format = directory.value(FORMAT, 1);
  const mirrored = directory.value(FILL_ORDER, 1) === 2 && depth < 8;
  const [subX = 2, subY = 2] = directory.values(SUBSAMPLING), coarse = layout.photometric === YCC && !separate && depth === 8 && samples === 3 && subX * subY > 1;

  for (const { x, y, width: across, height: down, data } of blocks) {
    const stride = (across * together * depth + 7) >> 3;
    const planes = data.map((packed) => {
      try {
        const bytes = unpack(mirrored ? packed.map((byte) => MIRRORED[byte]!) : packed, stride * down, { columns: across, rows: down, options });
        if (coarse) return spread(bytes, across, down, subX, subY);
        return differences ? undoDifferences(bytes, stride, together, depth, littleEndian) : bytes;
      } catch (error) {
        if (error instanceof InflateError || error instanceof RangeError) return new Uint8Array(); // the other blocks may be better
        throw error;
      }
    });
    const row = new Uint8Array(across * samples), wide = Math.min(across, width - x);
    for (let line = 0; line < Math.min(down, height - y) && line * stride < planes[0]!.length; line++) {
      planes.forEach((bytes, plane) => readSamples(bytes, line * stride, row, plane, separate ? samples : 1, depth, format, littleEndian, indexed));
      paint(row, wide, raster.data, ((y + line) * width + x) * 4);
      if (line % 16 === 15) yield;
    }
    yield;                                 // many have only a few lines
  }
  return raster;
}

// Samples of any size as bytes, or as they are if they are places in a palette.
function readSamples(bytes: Uint8Array, at: number, row: Uint8Array, first: number, step: number, depth: number, format: number, littleEndian: boolean, indexed: boolean): void {
  const SIGNED = 2, FLOAT = 3;
  if (depth % 8) {
    const mask = (1 << depth) - 1, scale = indexed ? 1 : 255 / mask;
    for (let to = first, bit = at * 8; to < row.length; to += step, bit += depth) {
      const next = (bytes[bit >> 3]! << 16) | (bytes[(bit >> 3) + 1]! << 8) | bytes[(bit >> 3) + 2]!;
      row[to] = ((next >> (24 - depth - (bit & 7))) & mask) * scale;
    }
    return;
  }
  const size = depth / 8;
  if (depth === 32 && format === FLOAT) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let to = first; to < row.length && at + 4 <= bytes.length; to += step, at += 4) row[to] = Math.max(0, Math.min(255, Math.round(view.getFloat32(at, littleEndian) * 255)));
    return;
  }
  // The highest byte is enough.
  const flip = format === SIGNED ? 128 : 0;
  for (let to = first, from = at + (littleEndian ? size - 1 : 0); to < row.length; to += step, from += size) row[to] = bytes[from]! ^ flip;
}

// Each sample was stored as what it is more than the one before it in its row.
function undoDifferences(packed: Uint8Array, stride: number, samples: number, depth: number, littleEndian: boolean): Uint8Array {
  const bytes = packed.slice(), size = depth / 8;
  if (depth % 8) return bytes;
  for (let row = 0; row < bytes.length; row += stride) {
    for (let at = row + samples * size; at < Math.min(row + stride, bytes.length); at += size) {
      let carry = 0;
      for (let i = 0; i < size; i++) {
        const place = at + (littleEndian ? i : size - 1 - i), sum = bytes[place]! + bytes[place - samples * size]! + carry;
        bytes[place] = sum;
        carry = sum >> 8;
      }
    }
  }
  return bytes;
}

// The color of several pixels that share it comes after their brightnesses.
function spread(packed: Uint8Array, width: number, height: number, subX: number, subY: number): Uint8Array {
  const bytes = new Uint8Array(width * height * 3), unit = subX * subY + 2, columns = Math.ceil(width / subX);
  for (let y = 0, to = 0; y < height; y++) {
    for (let x = 0; x < width; x++, to += 3) {
      const from = (Math.floor(y / subY) * columns + Math.floor(x / subX)) * unit;
      bytes[to] = packed[from + (y % subY) * subX + (x % subX)]!;
      bytes[to + 1] = packed[from + unit - 2]!;
      bytes[to + 2] = packed[from + unit - 1]!;
    }
  }
  return bytes;
}

// ---- samples to colors ----

const WHITE_IS_ZERO = 0, RGB = 2, PALETTE = 3, CMYK = 5, YCC = 6, LAB = 8;
type Convert = (row: Uint8Array, at: number, out: Uint8Array, to: number) => void;

function painter({ samples, photometric, depth }: Layout, directory: Directory): (row: Uint8Array, count: number, out: Uint8Array, to: number) => void {
  const [colors, convert] = conversion(photometric, samples, depth, directory);
  const MULTIPLIED = 1, SEPARATE = 2;
  // Some do not say what a fourth sample is for. It is transparency.
  const extra = samples > colors ? directory.value(EXTRA, 0) || (colors === 3 ? MULTIPLIED : 0) : 0, transparent = extra === MULTIPLIED || extra === SEPARATE;
  return (row, count, out, to) => {
    for (let i = 0, at = 0; i < count; i++, at += samples, to += 4) {
      convert(row, at, out, to);
      const alpha = out[to + 3] = transparent ? row[at + colors]! : 255;
      if (extra === MULTIPLIED && alpha) for (let i = to; i < to + 3; i++) out[i] = Math.min(255, (out[i]! * 255) / alpha);
    }
  };
}

// How many samples a color takes, and how it becomes red, green and blue.
function conversion(photometric: number, samples: number, depth: number, directory: Directory): [colors: number, convert: Convert] {
  if (photometric === PALETTE) {
    const map = directory.values(COLORS), size = 1 << depth, divisor = map.some((value) => value > 255) ? 256 : 1; // some write bytes
    return [1, (row, at, out, to) => {
      for (let i = 0; i < 3; i++) out[to + i] = map[row[at]! + i * size]! / divisor;
    }];
  }
  if (photometric === CMYK && samples >= 4) {
    return [4, (row, at, out, to) => {
      for (let i = 0; i < 3; i++) out[to + i] = ((255 - row[at + i]!) * (255 - row[at + 3]!)) / 255;
    }];
  }
  if (photometric === YCC && samples >= 3) {
    return [3, (row, at, out, to) => {
      const bright = row[at]!, blue = row[at + 1]! - 128, red = row[at + 2]! - 128;
      const set = (i: number, value: number) => { out[to + i] = Math.max(0, Math.min(255, value)); };
      set(0, bright + 1.402 * red);
      set(1, bright - 0.344136 * blue - 0.714136 * red);
      set(2, bright + 1.772 * blue);
    }];
  }
  if (photometric === LAB && samples >= 3) return [3, fromLab];
  if (photometric === RGB && samples >= 3) {
    return [3, (row, at, out, to) => {
      for (let i = 0; i < 3; i++) out[to + i] = row[at + i]!;
    }];
  }
  const flip = photometric === WHITE_IS_ZERO ? 255 : 0;
  return [1, (row, at, out, to) => { out[to] = out[to + 1] = out[to + 2] = row[at]! ^ flip; }];
}

// CIE L*a*b* under the light of print shops (D50), with a and b as signed bytes.
function fromLab(row: Uint8Array, at: number, out: Uint8Array, to: number): void {
  const signed = (value: number) => (value << 24) >> 24, cube = (t: number) => (t > 6 / 29 ? t ** 3 : (t - 4 / 29) * 3 * (6 / 29) ** 2);
  const fy = ((row[at]! / 255) * 100 + 16) / 116;
  const x = 0.9642 * cube(fy + signed(row[at + 1]!) / 500), y = cube(fy), z = 0.8249 * cube(fy - signed(row[at + 2]!) / 200);
  const color = fromLight([3.13386 * x - 1.61687 * y - 0.49061 * z, -0.97877 * x + 1.91614 * y + 0.03345 * z, 0.07195 * x - 0.22899 * y + 1.40524 * z]);
  for (let i = 0; i < 3; i++) out[to + i] = Math.max(0, Math.min(255, color[i]!));
}
