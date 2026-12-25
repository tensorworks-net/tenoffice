// What a JPEG file says about itself, without decoding it.
import { concat } from '../package/bytes.ts';
import { Reader } from './reader.ts';
import { readDirectory, resolutionOf } from './tiff-directory.ts';

export interface Jpeg {
  readonly width: number;
  readonly height: number;
  readonly depth: number;                  // bits of a value, nearly always 8
  readonly components: number;             // 1 gray, 3 color, 4 CMYK
  readonly progressive: boolean;
  readonly transform?: number;             // Adobe's marker: 0 as they are (RGB, CMYK), 1 YCbCr, 2 YCCK
  readonly inverted: boolean;              // CMYK as Adobe writes it: 255 is no ink. PDF needs /Decode [1 0 1 0 1 0 1 0]
  readonly dpi?: readonly [x: number, y: number];
  readonly orientation?: number;           // EXIF: 1 upright, 3 upside down, 6 and 8 on its side, the others mirrored
}

const APP0 = 0xe0, APP1 = 0xe1, APP14 = 0xee, SCAN = 0xda, END = 0xd9;
const NOT_FRAMES = [0xc4, 0xc8, 0xcc];     // among C0–CF: Huffman tables, reserved, arithmetic coding

export const isJpeg = (data: Uint8Array): boolean => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

export function readJpeg(data: Uint8Array): Jpeg | undefined {
  let transform: number | undefined, dpi: Jpeg['dpi'], orientation: number | undefined;
  for (const { marker, body } of segments(data)) {
    const reader = new Reader(body, 0, body.length, false);
    if (marker === APP0 && ascii(body, 0, 5) === 'JFIF\0' && body.length >= 12) {
      const unit = reader.seek(7).u8(), x = reader.u16(), y = reader.u16();
      if (x && y && (unit === 1 || unit === 2)) dpi = unit === 1 ? [x, y] : [x * 2.54, y * 2.54];
    } else if (marker === APP1 && ascii(body, 0, 6) === 'Exif\0\0') {
      const exif = readExif(body.subarray(6));
      orientation ??= exif.orientation;
      dpi ??= exif.dpi;
    } else if (marker === APP14 && ascii(body, 0, 5) === 'Adobe' && body.length >= 12) {
      transform = body[11];
    } else if (marker >= 0xc0 && marker <= 0xcf && !NOT_FRAMES.includes(marker) && body.length >= 6) {
      const depth = reader.u8(), height = reader.u16(), width = reader.u16(), components = reader.u8();
      const progressive = marker % 4 === 2;
      return { width, height, depth, components, progressive, transform, inverted: components === 4 && transform !== undefined, dpi, orientation };
    }
  }
  return undefined;
}

export interface Segment {
  readonly marker: number;
  readonly body: Uint8Array;
  readonly start: number;                  // of the marker in the file
}

// Up to the picture data, which has no length: the segment SCAN is the last.
export function* segments(data: Uint8Array): Generator<Segment> {
  for (let at = 2; at + 4 <= data.length; ) {
    if (data[at] !== 0xff) { at++; continue; }
    const start = at, marker = data[at + 1]!;
    if (marker === 0xff) { at++; continue; }                                    // padding
    if (marker === END) return;
    if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; } // these have no body
    const length = (data[at + 2]! << 8) | data[at + 3]!;
    yield { marker, start, body: data.subarray(at + 4, at + 2 + length) };
    if (marker === SCAN) return;
    at += 2 + Math.max(2, length);
  }
}

// Some files say both that they are JFIF, whose colors are always YCbCr, and in Adobe's marker that they are RGB. All that
// show pictures go by JFIF, but readers of PDF by the marker. Without it these are right as well.
export function withoutContradiction(data: Uint8Array): Uint8Array {
  let isJfif = false, components = 0, adobe: Segment | undefined;
  for (const segment of segments(data)) {
    const { marker, body } = segment;
    if (marker === APP0 && ascii(body, 0, 5) === 'JFIF\0') isJfif = true;
    else if (marker === APP14 && ascii(body, 0, 5) === 'Adobe' && body[11] === 0) adobe = segment;
    else if (marker >= 0xc0 && marker <= 0xcf && !NOT_FRAMES.includes(marker)) components = body[5] ?? 0;
  }
  return isJfif && adobe && components === 3 ? concat([data.subarray(0, adobe.start), data.subarray(adobe.start + 4 + adobe.body.length)]) : data;
}

// EXIF is a TIFF file of nothing but tags. Its first directory has what concerns us.
export function readExif(data: Uint8Array): ReturnType<typeof resolutionOf> {
  try {
    return resolutionOf(readDirectory(data));
  } catch {
    return {};
  }
}

export const ascii = (data: Uint8Array, at: number, length: number): string => String.fromCharCode(...data.subarray(at, at + length));
