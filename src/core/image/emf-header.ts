// The header of enhanced metafiles, [MS-EMF] 2.3.4.2: how large the picture is, and what its coordinates mean.
import type { Matrix } from '../paint/scene.ts';
import type { Pair } from './gdi.ts';
import { Reader } from './reader.ts';

export type Bounds = readonly [left: number, top: number, right: number, bottom: number];
export const pair = (reader: Reader): Pair => [reader.i32(), reader.i32()];
export const rect = (reader: Reader): Bounds => [reader.i32(), reader.i32(), reader.i32(), reader.i32()];

export const isEmf = (data: Uint8Array): boolean => data.length > 88 && data[0] === 1 && data[40] === 0x20 && data[41] === 0x45 && data[42] === 0x4d && data[43] === 0x46;

export interface EmfHeader {
  readonly width: number;                  // points
  readonly height: number;
  readonly device: Matrix;                 // device units to points
  readonly perMillimeter: Pair;            // device units in one
  readonly screen: Pair;                   // the size of the device
}

export function readEmfHeader(data: Uint8Array): EmfHeader {
  const reader = new Reader(data);
  const size = reader.skip(4).u32(), description = reader.seek(64).u32() || size; // which is behind the header, and counts as a part of it
  const bounds = rect(reader.seek(8)), frame = rect(reader);
  const pixels = pair(reader.seek(72)), millimeters = pair(reader);
  // Later versions repeat the size of the device in micrometers, which is more exact, if it is that at all.
  const [microX, microY] = Math.min(size, description, data.length) >= 108 ? pair(reader.seek(100)) : [0, 0];
  const exact = (micro: number, millimeters: number): number => (Math.abs(micro / 1000 - millimeters) <= 1 || (micro > 0 && millimeters <= 0) ? micro / 1000 : millimeters);
  const across = exact(microX, millimeters[0]), down = exact(microY, millimeters[1]);
  const perMillimeter: Pair = across > 0 && down > 0 && pixels[0] > 0 && pixels[1] > 0 ? [pixels[0] / across, pixels[1] / down] : [96 / 25.4, 96 / 25.4];
  // The frame is the picture's edge, in hundredths of a millimeter. Without one the bounds of what is drawn are.
  const framed = frame[2] > frame[0] && frame[3] > frame[1];
  const [left, top, right, bottom] = framed
    ? [(frame[0] / 100) * perMillimeter[0], (frame[1] / 100) * perMillimeter[1], (frame[2] / 100) * perMillimeter[0], (frame[3] / 100) * perMillimeter[1]]
    : [bounds[0], bounds[1], Math.max(bounds[2], bounds[0]) + 1, Math.max(bounds[3], bounds[1]) + 1];
  const scaleX = 72 / 25.4 / perMillimeter[0], scaleY = 72 / 25.4 / perMillimeter[1];
  return {
    width: (right - left) * scaleX,
    height: (bottom - top) * scaleY,
    device: [scaleX, 0, 0, scaleY, -left * scaleX, -top * scaleY],
    perMillimeter,
    screen: pixels,
  };
}
