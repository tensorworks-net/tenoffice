// The picture behind a sheet (BkHim). It is a Windows bitmap without the header that a file of one has.
import type { Media } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { readBmp, readDib } from '../../core/image/dib.ts';
import { decodeGif } from '../../core/image/gif.ts';
import { decodePng } from '../../core/image/png.ts';
import type { Raster } from '../../core/image/raster.ts';
import { concat } from '../../core/package/bytes.ts';
import { Writer, type Reader } from '../../core/ole/biff/bytes.ts';

const BITMAP = 9, FILE_HEADER = 14, CORE_HEADER = 12;

export function readBackground(reader: Reader): Media | undefined {
  if (reader.u16() !== BITMAP) return undefined;
  const size = reader.skip(2).u32(), data = reader.bytes(Math.min(size, reader.left));
  const header = new Writer().latin('BM').u32(FILE_HEADER + data.length).u32(0).u32(FILE_HEADER + readDib(data).end).done;
  return { type: 'image/bmp', data: concat([header, data]) };
}

const DECODERS: Readonly<Record<string, (data: Uint8Array) => Raster | Uint8Array>> = {
  'image/png': decodePng, 'image/gif': decodeGif, 'image/bmp': (data) => readBmp(data).decode(),
};

// False if the picture is of a kind that would have to be decoded, and there is no decoder: a JPEG.
export function writeBackground(out: Writer, { type, data }: Media): boolean {
  const pixels = entryOf(DECODERS, type)?.(data);
  if (!pixels || pixels instanceof Uint8Array || pixels.width > 0xffff || pixels.height > 0xffff) return false;
  const { width, height, data: rgba } = pixels, stride = (width * 3 + 3) & ~3;
  out.u16(BITMAP).u16(1).u32(CORE_HEADER + stride * height).u32(CORE_HEADER).u16(width).u16(height).u16(1).u16(24);
  const rows = new Uint8Array(stride * height);                // from the bottom up, blue first, without alpha: over white
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = ((height - 1 - y) * width + x) * 4, to = y * stride + x * 3, alpha = rgba[from + 3]! / 255;
    for (let i = 0; i < 3; i++) rows[to + i] = Math.round(rgba[from + 2 - i]! * alpha + 255 * (1 - alpha));
  }
  out.bytes(rows);
  return true;
}
