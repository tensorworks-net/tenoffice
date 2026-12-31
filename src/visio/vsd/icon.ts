// Stencil icons. Binary Visio packs the 1-bit transparency mask followed by the 4-bit colors.
// Both XML formats use an ICO file, with the two bitmaps in the opposite order.
import { toBase64 } from '../../core/base64.ts';
import { bytesOf } from '../../core/ole/biff/bytes.ts';
import { serialize, xml } from '../../core/package/xml.ts';
import { viewOf } from './container.ts';

const HEADER = 14, PALETTE = [
  0x000000, 0x800000, 0x008000, 0x808000, 0x000080, 0x800080, 0x008080, 0x808080,
  0xc0c0c0, 0xff0000, 0x00ff00, 0xffff00, 0x0000ff, 0xff00ff, 0x00ffff, 0xffffff,
];
const color = (index: number): number => index === 7 ? 8 : index === 8 ? 7 : index; // the two grays

export function iconOf(data: Uint8Array, spend: (bytes: number) => void): string | undefined {
  if (data.length <= HEADER) return undefined;
  const view = viewOf(data), width = view.getUint16(2, true), height = view.getUint16(4, true);
  if ((width !== 32 && width !== 64) || (height !== 32 && height !== 64)) return undefined;
  const size = width * height / 8, bits = new Uint8Array(size * 5);
  // The packed length in some Visio 2003 icons is wrong. The end of the part and the bitmap sizes are reliable.
  let at = HEADER, written = 0;
  while (at < data.length) {
    const run = data[at++]!, count = run & 127;
    if (!count || written + count > bits.length) return undefined;
    if (run & 128) {
      if (at === data.length) return undefined;
      bits.fill(data[at++]!, written, written + count);
    } else {
      if (at + count > data.length) return undefined;
      bits.set(data.subarray(at, at + count), written);
      at += count;
    }
    written += count;
  }
  if (written !== bits.length) return undefined;
  spend((bits.length + 126) * 2);
  const mask = bits.subarray(0, size), pixels = bits.subarray(size);
  for (let i = 0; i < pixels.length; i++) {
    const pair = pixels[i]!, hidden = mask[i >> 2]! >>> (6 - 2 * (i & 3));
    pixels[i] = (hidden & 2 ? 0 : color(pair >> 4) << 4) | (hidden & 1 ? 0 : color(pair & 15));
  }
  const icon = bytesOf((out) => {
    out.u16(0).u16(1).u16(1).u8(width).u8(height).u8(16).zeros(5).u32(40 + 64 + bits.length).u32(22);
    out.u32(40).u32(width).u32(2 * height).u16(1).u16(4).u32(0).u32(bits.length).zeros(16);
    for (const rgb of PALETTE) out.u32(rgb);
    out.bytes(pixels).bytes(mask);
  });
  return serialize(xml('vis:Icon', null, toBase64(icon)));
}
