// Raster operations: how GDI combines a picture and a brush with what is on the page already. Our backends can only paint
// over it. But whatever an operation is, to a bit of the destination it does one of four things: leave it, invert it,
// clear it or set it, which is `D & keep ^ flip`. Operations in a row are again one such operation. So the old idioms for
// pictures with holes (AND with a mask, then OR or XOR with the picture) come out exactly, as a picture with alpha.
import type { Rgba } from '../color.ts';
import { checkSize, createRaster, pixelsOf, type Raster } from './raster.ts';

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
  const pixels = source ? pixelsOf(source) : Int32Array.of(0xff000000);
  // What becomes of a destination of 0 and of 1, for the bits of the pattern and one bit of the source.
  const result = (bit: number, destination: number): number =>
    (pattern & -((rop >> (4 + 2 * bit + destination)) & 1)) | (~pattern & -((rop >> (2 * bit + destination)) & 1));
  const flipOn = result(1, 0), flipOff = result(0, 0), keepOn = flipOn ^ result(1, 1), keepOff = flipOff ^ result(0, 1);
  for (let at = 0; at < pixels.length; at++) {
    const pixel = pixels[at]!;
    if (pixel >>> 24 === 0) { keep[at] = ALL; continue; } // a hole in the source itself
    keep[at] = ((pixel & keepOn) | (~pixel & keepOff)) & ALL;
    flip[at] = ((pixel & flipOn) | (~pixel & flipOff)) & ALL;
  }
  return { width, height, keep, flip };
}

export const isIdle = ({ keep, flip }: RasterOperation): boolean => keep.every((bits, at) => bits === ALL && !flip[at]);

// First one, then the other, in the resolution of the finer. The first is used up: its numbers become those of the result,
// for a scanned page takes a hundred megabytes for each.
export function compose(first: RasterOperation, second: RasterOperation): RasterOperation {
  const width = Math.max(first.width, second.width), height = Math.max(first.height, second.height);
  checkSize(width, height);
  const both = resize(first, width, height), one = second.keep.length === 1, { keep, flip } = one ? second : resize(second, width, height);
  for (let at = 0; at < both.keep.length; at++) {
    const from = one ? 0 : at, kept = keep[from]!;
    both.keep[at]! &= kept;
    both.flip[at] = (both.flip[at]! & kept) ^ flip[from]!;
  }
  return both;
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
// they should be, Windows inverts it. Nobody meant that. This changes the operation itself.
export function cleaned(operation: RasterOperation): RasterOperation {
  const { keep, flip } = operation;
  for (let at = 0; at < keep.length; at++) if (keep[at] === ALL) flip[at] = 0;
  return operation;
}

// The picture that looks the same painted over a white page. Where the operation is to darken by a gray, or to leave
// some pixels alone, it is right over anything.
export function operationRaster({ width, height, keep, flip }: RasterOperation): Raster {
  const raster = createRaster(width, height), { data } = raster, pixels = pixelsOf(raster);
  for (let at = 0, to = 0; at < keep.length; at++, to += 4) {
    const kept = keep[at]!, onBlack = flip[at]!, onWhite = kept ^ onBlack;
    if (!kept) pixels[at] = onBlack | 0xff000000;
    if (!kept || (kept === ALL && onBlack === 0)) continue;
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
