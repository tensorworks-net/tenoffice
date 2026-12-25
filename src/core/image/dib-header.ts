// How large a Windows bitmap is, and how its pixels are stored: of files (.bmp), and of device independent bitmaps without
// the file's header. See [MS-WMF] 2.2.2.9.
import { Reader } from './reader.ts';

export const FILE_HEADER = 14;

export interface DibHeader {
  readonly size: number;                   // of the header itself, without what may follow it
  readonly width: number;
  readonly height: number;                 // negative: the rows go from the top down
  readonly depth: number;
  readonly compression: number;
  readonly colors: number;                 // how many the table has, or 0: as many as there can be
  readonly dpi?: readonly [number, number];
}

export const CORE = 12;                    // the size of the first kind of header, which has numbers of 16 bits

export const isBmp = (data: Uint8Array): boolean => data[0] === 0x42 && data[1] === 0x4d && data.length > FILE_HEADER + CORE;

export function isDib(data: Uint8Array): boolean {
  if (data.length < 16 || data[1] || data[2] || data[3]) return false;
  const reader = new Reader(data), size = reader.u32();
  if (![CORE, 40, 52, 56, 64, 108, 124].includes(size)) return false;
  reader.skip(size === CORE ? 4 : 8);
  return reader.u16() === 1 && [1, 2, 4, 8, 16, 24, 32].includes(reader.u16());
}

export function readDibHeader(data: Uint8Array): DibHeader {
  const reader = new Reader(data), size = reader.u32(), core = size === CORE;
  if (!core && size < 16) throw new RangeError('Not a bitmap');
  const width = core ? reader.u16() : reader.i32(), height = core ? reader.i16() : reader.i32(), depth = reader.skip(2).u16(), compression = core ? 0 : reader.u32();
  const field = (at: number): number => (size >= at + 4 ? new Reader(data, at).u32() : 0);
  const across = field(24), down = field(28), MOST = 1e6; // pixels in a meter
  return { size, width, height, depth, compression, colors: field(32), dpi: across && down && across < MOST && down < MOST ? [across * 0.0254, down * 0.0254] : undefined };
}
