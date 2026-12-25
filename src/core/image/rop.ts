// Raster operations: how GDI combines a picture and a brush with what is on the page already. Our backends can only paint
// over it. But whatever an operation is, to a bit of the destination it does one of four things: leave it, invert it,
// clear it or set it, which is `D & keep ^ flip`. Operations in a row are again one such operation. So the old idioms for
// pictures with holes (AND with a mask, then OR or XOR with the picture) come out exactly, as a picture with alpha.
import type { Rgba } from '../color.ts';
import { checkSize, createRaster, type Raster } from './raster.ts';

export interface RasterOperation {
  readonly width: number;
  readonly height: number;
  readonly keep: Uint32Array;              // for each pixel, 0xBBGGRR
  readonly flip: Uint32Array;
}

export const COPY = 0xcc;                  // the source as it is
export const PATTERN_COPY = 0xf0;
const ALL = 0xffffff;

// `rop` is the operation's truth table: bit PSD (pattern, source, destination, as a number) is the result for them.
export function rasterOperation(rop: number, pattern: number, source?: Raster): RasterOperation {
  const width = source?.width ?? 1, height = source?.height ?? 1;
  const keep = new Uint32Array(width * height), flip = new Uint32Array(width * height);
  const pixels = source ? new Uint32Array(source.data.buffer, source.data.byteOffset, width * height) : Uint32Array.of(0xff000000);
  // The four combinations of pattern and source: what they do to a destination of 0, and whether one of 1 differs.
  const cases = [0, 1, 2, 3].map((i) => {
    const onZero = (rop >> (2 * i)) & 1, onOne = (rop >> (2 * i + 1)) & 1;
    return { p: i & 2 ? pattern : ~pattern, s: i & 1 ? 0 : -1, flips: -onZero, keeps: -(onZero ^ onOne) };
  });
  for (let at = 0; at < pixels.length; at++) {
    const pixel = pixels[at]!;
    if (pixel >>> 24 === 0) { keep[at] = ALL; continue; } // a hole in the source itself
    let kept = 0, flipped = 0;
    for (const { p, s, flips, keeps } of cases) {
      const here = p & (pixel ^ s);
      kept |= here & keeps;
      flipped |= here & flips;
    }
    keep[at] = kept & ALL;
    flip[at] = flipped & ALL;
  }
  return { width, height, keep, flip };
}

export const isIdle = ({ keep, flip }: RasterOperation): boolean => keep.every((bits, at) => bits === ALL && !flip[at]);

// First one, then the other, in the resolution of the finer.
export function compose(first: RasterOperation, second: RasterOperation): RasterOperation {
  const width = Math.max(first.width, second.width), height = Math.max(first.height, second.height);
  checkSize(width, height);
  const a = resize(first, width, height), one = second.keep.length === 1, b = one ? second : resize(second, width, height), each = one ? 0 : 1;
  return {
    width,
    height,
    keep: a.keep.map((keep, at) => keep & b.keep[at * each]!),
    flip: a.flip.map((flip, at) => (flip & b.keep[at * each]!) ^ b.flip[at * each]!),
  };
}

function resize(operation: RasterOperation, width: number, height: number): RasterOperation {
  if (operation.width === width && operation.height === height) return operation;
  const scale = (from: Uint32Array): Uint32Array => {
    const to = new Uint32Array(width * height);
    for (let y = 0, at = 0; y < height; y++) {
      const row = Math.floor((y * operation.height) / height) * operation.width;
      for (let x = 0; x < width; x++) to[at++] = from[row + Math.floor((x * operation.width) / width)]!;
    }
    return to;
  };
  return { width, height, keep: scale(operation.keep), flip: scale(operation.flip) };
}

// The operation of a pen or brush with a mix mode (R2_…, 1 to 16), as the color it paints a white page with.
export function mixedColor(mode: number, [red, green, blue, alpha]: Rgba): Rgba {
  const table = mode - 1, rop = ((table & 3) * 0x05) | ((table >> 2) * 0x50); // the same, whatever the source
  const { data } = operationRaster(rasterOperation(rop, red | (green << 8) | (blue << 16)));
  return [data[0]!, data[1]!, data[2]!, (data[3]! / 255) * alpha];
}

// An icon is drawn with its mask and then its colors. Where the mask leaves the page alone but the colors are not black, as
// they should be, Windows inverts it. Nobody meant that.
export const cleaned = (operation: RasterOperation): RasterOperation => ({ ...operation, flip: operation.flip.map((flip, at) => (operation.keep[at] === ALL ? 0 : flip)) });

// The picture that looks the same painted over a white page. Where the operation is to darken by a gray, or to leave
// some pixels alone, it is right over anything.
export function operationRaster({ width, height, keep, flip }: RasterOperation): Raster {
  const raster = createRaster(width, height), { data } = raster;
  for (let at = 0, to = 0; at < keep.length; at++, to += 4) {
    const kept = keep[at]!, onBlack = flip[at]!, onWhite = kept ^ onBlack;
    if (kept === ALL && onBlack === 0) continue;
    let alpha = 0;
    for (let shift = 0; shift < 24; shift += 8) {
      const difference = ((onWhite >> shift) & 255) - ((onBlack >> shift) & 255);
      alpha = Math.max(alpha, 255 - Math.max(0, difference));
    }
    for (let i = 0; i < 3; i++) data[to + i] = alpha ? Math.max(0, 255 - ((255 - ((onWhite >> (8 * i)) & 255)) * 255) / alpha) : 0;
    data[to + 3] = alpha;
  }
  return raster;
}
