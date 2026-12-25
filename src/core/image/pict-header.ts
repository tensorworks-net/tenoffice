// The header of QuickDraw pictures, as the Mac had them.
import { Reader } from './reader.ts';

export interface PictHeader {
  readonly left: number;                   // of the coordinates
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;                  // points
  readonly height: number;
  readonly version: 1 | 2;
  readonly start: number;                  // where the instructions begin
}

const FILE_HEADER = 512;                   // of zeros, in files; not in documents
const VERSION_1 = 0x1101, VERSION_2 = 0x0011, HEADER = 0x0c00;

const at = (data: Uint8Array): number | undefined => [0, FILE_HEADER].find((start) => {
  const word = (offset: number) => (data[start + offset]! << 8) | data[start + offset + 1]!;
  return data.length > start + 14 && (word(10) === VERSION_1 || (word(10) === VERSION_2 && word(12) === 0x02ff));
});

export const isPict = (data: Uint8Array): boolean => at(data) !== undefined;

export function readPictHeader(data: Uint8Array): PictHeader {
  const reader = new Reader(data, at(data) ?? 0, data.length, false);
  let [top, left, bottom, right] = reader.skip(2).list(4, 2, () => reader.i16()) as [number, number, number, number];
  if (reader.u16() === VERSION_1) return { left, top, right, bottom, width: right - left, height: bottom - top, version: 1, start: reader.at };
  let width = right - left, height = bottom - top;
  const start = reader.skip(2).at;
  // The later kind of header has a resolution, and the frame in it.
  if (reader.u16() === HEADER && reader.i16() === -2) {
    const across = reader.skip(2).u32() / 65536, down = reader.u32() / 65536;
    [top, left, bottom, right] = reader.list(4, 2, () => reader.i16()) as [number, number, number, number];
    if (across > 0 && down > 0) [width, height] = [((right - left) / across) * 72, ((bottom - top) / down) * 72];
  }
  return { left, top, right, bottom, width, height, version: 2, start };
}
