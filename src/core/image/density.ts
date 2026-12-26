// Notes in a PNG or a JPEG how many of its pixels make an inch, for programs that put it on paper. Browsers do not.
import { concat } from '../package/bytes.ts';
import { crc32 } from '../package/checksum.ts';
import { isPng, SIGNATURE } from './png-header.ts';

const HEADER_END = SIGNATURE.length + 25;  // of a PNG: IHDR is first and always as long

export function withDensity(data: Uint8Array<ArrayBuffer>, perInch: number): Uint8Array<ArrayBuffer> {
  if (isPng(data)) {
    const chunk = new Uint8Array(21), view = new DataView(chunk.buffer), perMeter = Math.round(perInch / 0.0254);
    view.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
    view.setUint32(8, perMeter);
    view.setUint32(12, perMeter);
    chunk[16] = 1;                          // to the meter
    view.setUint32(17, crc32(chunk.subarray(4, 17)));
    return concat([data.subarray(0, HEADER_END), chunk, data.subarray(HEADER_END)]);
  }
  // A JPEG that begins with a JFIF header has a place for it.
  const isJfif = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff && data[3] === 0xe0 && String.fromCharCode(...data.subarray(6, 10)) === 'JFIF';
  if (!isJfif) return data;
  const dots = Math.min(0xffff, Math.round(perInch)), noted = data.slice();
  noted.set([1, dots >> 8, dots & 255, dots >> 8, dots & 255], 13);
  return noted;
}
