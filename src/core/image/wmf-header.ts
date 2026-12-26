// How large a Windows metafile is, [MS-WMF] 2.3.2, and a way through its records.
import type { Pair } from './gdi.ts';
import { Reader } from './reader.ts';

export const SET_WINDOW_ORIGIN = 0x020b, SET_WINDOW_EXTENT = 0x020c;
const PLACEABLE = 0x9ac6cdd7;

export const isWmf = (data: Uint8Array): boolean => {
  if (data.length < 24) return false;
  const view = new DataView(data.buffer, data.byteOffset);
  if (view.getUint32(0, true) === PLACEABLE) return true;
  const type = view.getUint16(0, true), version = view.getUint16(4, true);
  return (type === 1 || type === 2) && view.getUint16(2, true) === 9 && (version === 0x100 || version === 0x300);
};

export interface WmfHeader {
  readonly origin: Pair;                   // the window: where the coordinates start and how far they go, down if negative
  readonly extent: Pair;
  readonly width: number;                  // points
  readonly height: number;
}

// The size of a file that only says what its coordinates run over is a guess: pixels. Nothing if the file leaves both open.
export function readWmfHeader(data: Uint8Array): WmfHeader | undefined {
  if (!hasHeaders(data)) return undefined;
  const reader = new Reader(data);
  if (reader.u32() === PLACEABLE) {
    const [left, top, right, bottom] = [reader.skip(2).i16(), reader.i16(), reader.i16(), reader.i16()], perInch = reader.u16() || 1440;
    if (left !== right && top !== bottom) {
      return { origin: [left, top], extent: [right - left, bottom - top], width: (Math.abs(right - left) / perInch) * 72, height: (Math.abs(bottom - top) / perInch) * 72 };
    }
  }
  let origin: Pair = [0, 0];
  for (const { type, reader } of records(data)) {
    if (type === SET_WINDOW_ORIGIN) origin = pair(reader);
    if (type !== SET_WINDOW_EXTENT) continue;
    const extent = pair(reader);
    if (Math.abs(extent[0]) > 1 && Math.abs(extent[1]) > 1) return { origin, extent, width: Math.abs(extent[0]) * 0.75, height: Math.abs(extent[1]) * 0.75 };
  }
  return undefined;
}

const hasHeaders = (data: Uint8Array): boolean => data.length >= 18 && (new Reader(data).u32() !== PLACEABLE || data.length >= 40);

export function* records(data: Uint8Array): Generator<{ readonly type: number; readonly reader: Reader }> {
  if (!hasHeaders(data)) return;
  const file = new Reader(data);
  if (file.u32() === PLACEABLE) {
    file.skip(18);
    if (file.u32() === 0x10000) file.at -= 2; // GDI+ rounds the length of that header up
    else file.at -= 4;
  } else file.at = 0;
  for (file.skip(18); file.left >= 6; ) {
    const length = file.u32() * 2 - 6, type = file.u16();
    if (type === 0 || length < 0) return;
    yield { type, reader: file.sub(Math.min(length, file.left)) };
  }
}

// Arguments are in the opposite order of the function's: y comes first.
export const pair = (reader: Reader): Pair => {
  const y = reader.i16();
  return [reader.i16(), y];
};
