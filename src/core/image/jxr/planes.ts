// From the bits of a JPEG XR picture to the numbers of its components.
import { Bands, type Place } from './bands.ts';
import { BitReader } from './bits.ts';
import { across, COLOR_420, COLOR_422, down, newMacroblock, type Format } from './format.ts';
import { readQualities, type Header, type Plane } from './header.ts';
import { DOWN, expectHighs, highsAlong, Lows } from './predict.ts';
import { stepOf } from './steps.ts';
import { halfToPixels, smooth, smoothHalf, toPixels, type Samples } from './transform.ts';

// The numbers of one component, row by row; `width` is a multiple of 8 or 16.
export interface Component {
  readonly samples: Samples;
  readonly width: number;
  readonly height: number;
}

const isHalf = ({ kind }: Format, component: number): boolean => component > 0 && (kind === COLOR_420 || kind === COLOR_422);

// The components of each plane.
export function readPlanes(data: Uint8Array, header: Header): Component[][] {
  const { columns, rows, planes, tileColumns, tileRows, isLong } = header;
  const results = planes.map(({ format }) => Array.from({ length: format.components }, (_, c): Component => {
    const width = 4 * across(format, c) * columns, height = 4 * down(format, c) * rows;
    return { width, height, samples: isLong ? new Int32Array(width * height) : new Int16Array(width * height) };
  }));
  const lows = planes.map(({ format }) => new Lows(format, columns, rows)), across_ = tileColumns.length - 1;
  for (let row = 0; row < tileRows.length - 1; row++) {
    for (let column = 0; column < across_; column++) {
      const area = { left: tileColumns[column]!, right: tileColumns[column + 1]!, top: tileRows[row]!, bottom: tileRows[row + 1]! };
      try {
        readTile(data, header, row * across_ + column, area, lows, results);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error; // the rest of a damaged tile stays gray
      }
    }
  }
  planes.forEach((plane, i) => results[i]!.forEach((component, c) => toSamples(header, plane, component, c)));
  return results;
}

interface Area {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

function readTile(data: Uint8Array, header: Header, index: number, area: Area, lows: readonly Lows[], results: readonly (readonly Component[])[]): void {
  const { byBands, planes, offsets, trims } = header, count = byBands ? planes[0]!.bands : 1;
  let trim = 0;
  const readers = Array.from({ length: count }, (_, band) => {
    const bits = new BitReader(data, offsets[index * count + band] ?? data.length);
    if (bits.bits(24) !== 1) throw new RangeError('A tile is missing');
    bits.bits(8);
    if (trims && (!byBands || band === 3)) trim = bits.bits(4);
    return bits;
  });
  const [first] = readers, averageBits = first!, lowBits = readers[1] ?? first!, highBits = readers[2] ?? first!, lowestBits = readers[3] ?? first!;

  const tiles = planes.map((plane, p) => {
    const { format, isScaled, bands } = plane, { components } = format;
    const steps = (qualities: readonly number[], isLow: boolean): number[] => qualities.map((quality, c) => stepOf(quality, isScaled, !isLow || c === 0));
    const averages = plane.averages ?? readQualities(averageBits, components);
    const [lowSets, sameLows] = bands > 1 && !plane.lows ? readSets(lowBits, components, [averages]) : [plane.lows ?? [averages], false];
    const [highSets, sameHighs] = bands > 2 && !plane.highs ? readSets(highBits, components, lowSets) : [plane.highs ?? [averages], false];
    return {
      format, bands, lows: lows[p]!, components: results[p]!, coded: new Bands(format), macroblock: newMacroblock(format),
      averages: steps(averages, true), lowSteps: lowSets.map((set) => steps(set, true)), highSteps: highSets.map((set) => steps(set, false)), sameLows, sameHighs,
    };
  });
  const columns = area.right - area.left;
  for (let row = area.top; row < area.bottom; row++) {
    for (let column = area.left; column < area.right; column++) {
      const place: Place = { column: column - area.left, row: row - area.top, columns };
      for (const tile of tiles) {
        const { format, bands, coded, lowSteps, highSteps } = tile, { lows, highs } = tile.macroblock;
        lows.fill(0);
        highs.fill(0);
        const lowSet = bands > 1 && lowSteps.length > 1 && !tile.sameLows ? readChoice(lowBits, lowSteps.length) : 0;
        const highSet = bands > 2 && highSteps.length > 1 && !tile.sameHighs ? readChoice(highBits, highSteps.length) : tile.sameHighs ? lowSet : 0;
        coded.averages(averageBits, lows, place);
        if (bands > 1) coded.lows(lowBits, lows, place);
        tile.lows.expect(lows, column, row, lowSet, place.column > 0, place.row > 0, 1);
        if (bands > 2) {
          const along = highsAlong(format, lows);
          coded.highs(highBits, bands > 3 ? lowestBits : undefined, trim, highs, along === DOWN, place);
          expectHighs(format, highs, along, 1);
        }
        tile.components.forEach((component, c) => put(component, format, c, column, row, tile.macroblock, tile.averages[c]!, lowSteps[lowSet]![c]!, highSteps[highSet]![c]!));
      }
    }
  }
}

// Those of the band before, or up to 16 of its own of which each macroblock has one.
function readSets(bits: BitReader, components: number, before: readonly (readonly number[])[]): [sets: readonly (readonly number[])[], isSame: boolean] {
  if (bits.bits(1)) return [before, true];
  return [Array.from({ length: bits.bits(4) + 1 }, () => readQualities(bits, components)), false];
}
const readChoice = (bits: BitReader, count: number): number => (bits.bits(1) ? Math.min(count - 1, bits.bits(Math.ceil(Math.log2(count - 1)) || (count > 2 ? 1 : 0)) + 1) : 0);

function put({ samples, width }: Component, format: Format, c: number, column: number, row: number, { lows, highs }: { readonly lows: Int32Array; readonly highs: Int32Array },
  average: number, low: number, high: number): void {
  const wide = across(format, c), tall = down(format, c), start = 4 * (row * tall * width + column * wide);
  for (let block = 0; block < wide * tall; block++) {
    const at = start + 4 * (Math.floor(block / wide) * width + (block % wide)), from = 256 * c + 16 * block;
    for (let i = 1; i < 16; i++) samples[at + (i & 3) + (i >> 2) * width] = highs[from + i]! * high;
    samples[at] = lows[16 * c + block]! * (block ? low : average);
  }
}

// The two levels of the transform, first of the averages, which are four numbers apart.
function toSamples({ overlap, hardTiles, isOld, tileColumns, tileRows, columns, rows }: Header, { format, isScaled }: Plane, { samples, width, height }: Component, c: number): void {
  const half = isHalf(format, c), wide = 4 * across(format, c), tall = 4 * down(format, c), right = 4, below = 4 * width;
  const across_ = hardTiles ? tileColumns : [0, columns], down_ = hardTiles ? tileRows : [0, rows];
  const areas = down_.slice(1).flatMap((bottom, y) => across_.slice(1).map((end, x) => ({ left: across_[x]! * wide, top: down_[y]! * tall, width: (end - across_[x]!) * wide, height: (bottom - down_[y]!) * tall })));

  for (let y = 0; y < height; y += tall) {
    for (let x = 0; x < width; x += wide) {
      if (half) halfToPixels(samples, y * width + x, right, below, tall / 4);
      else toPixels(samples, y * width + x, right, below);
    }
  }
  if (c > 0 && isScaled) for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) samples[y * width + x]! *= 2;
  if (overlap > 1) for (const area of areas) (half ? smoothHalf : smooth)(samples, area.top * width + area.left, right, below, area.width / 4, area.height / 4, isOld);
  for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) toPixels(samples, y * width + x, 1, width);
  if (overlap > 0) for (const area of areas) smooth(samples, area.top * width + area.left, 1, width, area.width, area.height, isOld);
}
