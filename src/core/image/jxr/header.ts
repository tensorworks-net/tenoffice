// The beginning of the picture itself in a JPEG XR file (ITU-T T.832, 8.3 to 8.6): its size, its tiles, and how its numbers are to be read.
import { checkSize } from '../raster.ts';
import type { BitReader } from './bits.ts';
import { COLOR_420, COLOR_422, COLOR_444, GRAY, SEPARATE, YUVK, type Format } from './format.ts';

export interface Plane {
  readonly format: Format;
  readonly isScaled: boolean;              // three more bits were kept while computing
  readonly bands: number;                  // 1 averages, 2 with lows, 3 with highs, 4 with their lowest bits
  readonly centering: readonly [x: number, y: number]; // of colors of half the size, in quarters of a pixel
  readonly shift: number;
  readonly mantissa: number;
  readonly bias: number;
  // One for each component, and of these a list to choose from. Undefined if each tile says it.
  readonly averages?: readonly number[];
  readonly lows?: readonly (readonly number[])[];
  readonly highs?: readonly (readonly number[])[];
}

export interface Header {
  readonly width: number;
  readonly height: number;
  readonly left: number;                   // where it is in what is coded
  readonly top: number;
  readonly columns: number;                // of macroblocks
  readonly rows: number;
  readonly tileColumns: readonly number[]; // where tiles begin, and where the last one ends
  readonly tileRows: readonly number[];
  readonly hardTiles: boolean;             // nothing is smoothed across their edges
  readonly isOld: boolean;                 // smoothed in another way than now
  readonly byBands: boolean;               // each tile has its bands one after the other, not mixed
  readonly overlap: number;                // 0 nothing is smoothed, 1 the pixels, 2 the averages too
  readonly isLong: boolean;                // some numbers do not fit in 16 bits
  readonly trims: boolean;
  readonly swapped: boolean;               // red and blue
  readonly color: number;                  // what the numbers are, and how large: OUTPUT_CLR_FMT and OUTPUT_BITDEPTH
  readonly depth: number;
  readonly planes: readonly Plane[];       // the picture, and its transparency
  readonly offsets: readonly number[];     // of the tiles, or of their bands, in the data
}

const SIGNATURE = [0x57, 0x4d, 0x50, 0x48, 0x4f, 0x54, 0x4f, 0];
const BD16 = 2, BD16S = 3, BD32S = 6, BD32F = 7;

export function readHeader(bits: BitReader): Header {
  const flag = (): boolean => bits.bits(1) === 1, some = <T>(count: number, read: () => T): T[] => Array.from({ length: count }, read);
  if (SIGNATURE.some((byte) => bits.bits(8) !== byte) || bits.bits(4) !== 1) throw new RangeError('Not a JPEG XR picture');
  const hardTiles = flag(), isOld = bits.bits(3) === 0;
  const hasTiles = flag(), byBands = flag();
  bits.bits(3);
  const hasIndex = flag(), overlap = bits.bits(2), isShort = flag(), isLong = flag(), hasMargins = flag(), trims = flag();
  bits.bits(1);
  const swapped = flag();
  bits.bits(1);
  const hasAlpha = flag(), color = bits.bits(4), depth = bits.bits(4), size = isShort ? 16 : 32;
  const width = bits.bits(size) + 1, height = bits.bits(size) + 1;
  checkSize(width, height);
  const [across, down] = hasTiles ? [bits.bits(12), bits.bits(12)] : [0, 0];
  const widths = some(across, () => bits.bits(size / 2)), heights = some(down, () => bits.bits(size / 2));
  const [top, left, bottom, right] = hasMargins ? [bits.bits(6), bits.bits(6), bits.bits(6), bits.bits(6)] as const : [0, 0, 0, 0] as const;
  const columns = Math.ceil((left + width + right) / 16), rows = Math.ceil((top + height + bottom) / 16);
  const planes = [readPlane(bits, depth), ...(hasAlpha ? [readPlane(bits, depth)] : [])];

  const tiles = (across + 1) * (down + 1), entries = byBands ? tiles * planes[0]!.bands : tiles;
  if (hasIndex && bits.bits(16) !== 1) throw new RangeError('The list of tiles is missing');
  const offsets = hasIndex ? some(entries, () => readLength(bits)) : [0], more = readLength(bits);
  for (let i = 0; i < more; i++) bits.bits(8); // for which readers it is meant
  const start = bits.at;
  return {
    width, height, left, top, columns, rows, tileColumns: edges(widths, columns), tileRows: edges(heights, rows),
    hardTiles, isOld, byBands, overlap, isLong, trims, swapped, color, depth, planes, offsets: offsets.map((offset) => start + offset),
  };
}

function edges(sizes: readonly number[], end: number): number[] {
  const result = [0];
  for (const size of sizes) result.push(Math.min(end, result.at(-1)! + size));
  return [...result, end];
}

function readLength(bits: BitReader): number {
  const first = bits.bits(8);
  if (first < 0xfb) return first * 256 + bits.bits(8);
  return first === 0xfb ? bits.bits(32) : first === 0xfc ? bits.bits(32) * 2 ** 32 + bits.bits(32) : 0;
}

const COMPONENTS: Readonly<Record<number, number>> = { [GRAY]: 1, [COLOR_420]: 3, [COLOR_422]: 3, [COLOR_444]: 3, [YUVK]: 4 };

function readPlane(bits: BitReader, depth: number): Plane {
  const kind = bits.bits(3), isScaled = bits.bits(1) === 1, bands = 4 - bits.bits(4), centering: [number, number] = [0, 0];
  let components = COMPONENTS[kind] ?? 0;
  if (kind === COLOR_420 || kind === COLOR_422 || kind === COLOR_444) {
    centering[0] = bits.bits(4) & 7;       // for the last of them, only bits without a meaning
    centering[1] = bits.bits(4) & 7;
  } else if (kind === SEPARATE) {
    const count = bits.bits(4);
    components = count === 15 ? bits.bits(12) + 16 : count + 1;
    if (count !== 15) bits.bits(4);
  }
  if (!components || components > 16 || bands < 1) throw new RangeError('An unknown kind of JPEG XR picture');
  const shift = depth === BD16 || depth === BD16S || depth === BD32S ? bits.bits(8) : 0;
  const [mantissa, bias] = depth === BD32F ? [bits.bits(8), (bits.bits(8) << 24) >> 24] as const : [0, 0] as const;
  const averages = bits.bits(1) ? readQualities(bits, components) : undefined;
  let lows, highs;
  if (bands > 1) {
    bits.bits(1);
    if (bits.bits(1)) lows = [readQualities(bits, components)];
  }
  if (bands > 2) {
    bits.bits(1);
    if (bits.bits(1)) highs = [readQualities(bits, components)];
  }
  bits.align();
  return { format: { kind, components }, isScaled, bands, centering, shift, mantissa, bias, averages, lows, highs };
}

// One for each component: the same for all, one for brightness and one for color, or each its own.
export function readQualities(bits: BitReader, components: number): number[] {
  const mode = components > 1 ? bits.bits(2) : 0, first = bits.bits(8);
  if (mode === 0) return new Array<number>(components).fill(first);
  if (mode === 1) return [first, ...new Array<number>(components - 1).fill(bits.bits(8))];
  return [first, ...Array.from({ length: components - 1 }, () => bits.bits(8))];
}
