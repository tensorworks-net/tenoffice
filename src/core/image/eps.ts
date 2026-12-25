// Encapsulated PostScript. Showing it takes a PostScript interpreter, but most files bring a preview for those that have
// none: a TIFF or a WMF next to the PostScript, or, in files from other systems than Windows, a bitmap in its comments.
import type { Media } from '../document/document.ts';
import { ascii } from './jpeg.ts';
import { createRaster, type Raster } from './raster.ts';
import { Reader } from './reader.ts';

const MAGIC = 0xc6d3d0c5;

export function epsPreview(data: Uint8Array): Media | Raster | undefined {
  const reader = new Reader(data);
  if (data.length >= 30 && reader.u32() === MAGIC) {
    const [wmf, wmfLength, tiff, tiffLength] = reader.skip(8).list(4, 4, () => reader.u32()) as [number, number, number, number];
    if (tiff && tiffLength) return { type: 'image/tiff', data: data.subarray(tiff, tiff + tiffLength) };
    if (wmf && wmfLength) return { type: 'image/x-wmf', data: data.subarray(wmf, wmf + wmfLength) };
  }
  return bitmap(data);
}

// Rows of gray values in hexadecimal, from the top, 0 for white.
function bitmap(data: Uint8Array): Raster | undefined {
  let text = '';
  for (let at = 0; at < Math.min(data.length, 1 << 22); at += 4096) text += ascii(data, at, 4096);
  const [, size, digits] = /%%BeginPreview:([ \d]+)[\r\n]+([^]*?)%%EndPreview/.exec(text) ?? [];
  if (!size || !digits) return undefined;
  const [width = 0, height = 0, depth = 1] = size.trim().split(/\s+/).map(Number);
  if (![1, 2, 4, 8].includes(depth)) return undefined;
  const raster = createRaster(width, height), stride = (width * depth + 7) >> 3, most = (1 << depth) - 1;
  const bytes = Uint8Array.from(digits.replace(/[^\da-f]/gi, '').match(/../g) ?? [], (byte) => parseInt(byte, 16));
  for (let y = 0, to = 0; y < height; y++) {
    for (let x = 0; x < width; x++, to += 4) {
      const bit = x * depth, value = ((bytes[y * stride + (bit >> 3)] ?? 0) >> (8 - depth - (bit & 7))) & most;
      raster.data.fill(255 - (value * 255) / most, to, to + 3);
      raster.data[to + 3] = 255;
    }
  }
  return raster;
}
