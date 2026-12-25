// Pictures that QuickTime put into PICT files in a format of their own, mostly JPEG.
import type { Media } from '../document/document.ts';
import { box, type Box } from './pict-pixels.ts';
import type { Reader } from './reader.ts';
import { sniff } from './sniff.ts';

export function quickTime(reader: Reader): { media: Media; target: Box } | undefined {
  const fixed = (): number => reader.i32() / 65536;
  const [scaleX, , , , scaleY, , moveX, moveY] = reader.skip(2).list(8, 4, fixed) as [number, number, number, number, number, number, number, number];
  const matte = reader.skip(4).u32(), [left, top, right, bottom] = box(reader.skip(8 + 2)), mask = reader.skip(4).u32();
  if (matte) reader.skip(reader.u32() - 4 + matte);
  reader.skip(mask);
  const start = reader.at, length = reader.u32();
  const size = reader.skip(40).u32();
  reader.skip(start + length - reader.at);
  const data = reader.bytes(size ? Math.min(size, reader.left) : reader.left), type = sniff(data)?.type;
  return type ? { media: { type, data }, target: [left * scaleX + moveX, top * scaleY + moveY, right * scaleX + moveX, bottom * scaleY + moveY] } : undefined;
}
