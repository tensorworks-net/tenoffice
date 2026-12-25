// Pictures that QuickTime put into PICT files in a format of their own, mostly JPEG.
import type { Media } from '../document/document.ts';
import { box, type Box } from './pict-pixels.ts';
import { decodePng, readPng } from './png.ts';
import type { Raster } from './raster.ts';
import type { Reader } from './reader.ts';
import { sniff } from './sniff.ts';

export function quickTime(reader: Reader): { media: Media | Raster; target: Box } | undefined {
  const fixed = (): number => reader.i32() / 65536;
  const [scaleX, , , , scaleY, , moveX, moveY] = reader.skip(2).list(8, 4, fixed) as [number, number, number, number, number, number, number, number];
  const matte = reader.skip(4).u32(), [left, top, right, bottom] = box(reader.skip(8 + 2)), mask = reader.skip(4).u32();
  if (matte) reader.skip(reader.u32() - 4 + matte);
  reader.skip(mask);
  const start = reader.at, length = reader.u32();
  const size = reader.skip(40).u32();
  reader.skip(start + length - reader.at);
  const data = reader.bytes(size ? Math.min(size, reader.left) : reader.left), type = sniff(data)?.type;
  return type ? { media: type === 'image/png' ? visible(data) : { type, data }, target: [left * scaleX + moveX, top * scaleY + moveY, right * scaleX + moveX, bottom * scaleY + moveY] } : undefined;
}

// QuickTime wrote pictures without transparency as PNGs in which everything is transparent, and did not mind it.
function visible(png: Uint8Array): Media | Raster {
  const RGBA = 6, media = { type: 'image/png', data: png };
  if (readPng(png).type !== RGBA) return media;
  try {
    const picture = decodePng(png), { data } = picture;
    for (let at = 3; at < data.length; at += 4) if (data[at]) return media;
    for (let at = 3; at < data.length; at += 4) data[at] = 255;
    return picture;
  } catch {
    return media;                          // damaged: a browser may still show a part of it
  }
}
