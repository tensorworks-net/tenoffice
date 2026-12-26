// What kind of picture some bytes are, and how large, from the first few of them: the name of a file and the type that a
// document gives are often wrong. Nothing is decoded.
import { concat } from '../package/bytes.ts';
import { fromPixels, parseLength, POINTS_PER_INCH } from '../units.ts';
import { FILE_HEADER, isBmp, isDib, readDibHeader, type DibHeader } from './dib-header.ts';
import { isEmf, readEmfHeader } from './emf-header.ts';
import { ascii, isJpeg, readExif, readJpeg } from './jpeg.ts';
import { isPng } from './png-header.ts';
import { isPict, readPictHeader } from './pict-header.ts';
import { Reader } from './reader.ts';
import { isSvm, readSvmHeader } from './svm-header.ts';
import { readDirectory, resolutionOf } from './tiff-directory.ts';
import { isWmf, readWmfHeader } from './wmf-header.ts';

export interface PictureInfo {
  readonly type: string;                   // MIME
  readonly width: number;                  // pixels, before it is turned as `orientation` says. 0 if the file does not tell
  readonly height: number;
  readonly dpi?: readonly [x: number, y: number];
  readonly orientation?: number;           // EXIF: 1 upright, 3 upside down, 6 and 8 on its side, the others mirrored
  readonly vector?: true;                  // drawings: their pixels are 96 to the inch
}

export function sniff(data: Uint8Array): PictureInfo | undefined {
  for (const [type, is, read] of KINDS) {
    if (!is(data)) continue;
    let found: Partial<PictureInfo> | undefined;
    try {
      found = read(data);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error; // cut short: its kind is still known
    }
    return { type, width: 0, height: 0, ...found };
  }
  return undefined;
}

// How large it is meant to be shown, in points, standing upright.
export function naturalSize({ width, height, dpi = [96, 96], orientation = 1 }: PictureInfo): { width: number; height: number } {
  const [across, down] = [(width * POINTS_PER_INCH) / dpi[0], (height * POINTS_PER_INCH) / dpi[1]];
  return orientation > 4 ? { width: down, height: across } : { width: across, height: down };
}

const starts = (...bytes: number[]) => (data: Uint8Array): boolean => bytes.every((byte, i) => data[i] === byte);
const has = (at: number, text: string) => (data: Uint8Array): boolean => ascii(data, at, text.length) === text;
const drawing = ({ width, height }: { readonly width: number; readonly height: number }): Partial<PictureInfo> =>
  ({ width: fromPixels(width), height: fromPixels(height), vector: true });

type Kind = readonly [type: string, is: (data: Uint8Array) => boolean, read: (data: Uint8Array) => Partial<PictureInfo> | undefined];

// Those without a signature that can be relied on come last.
const KINDS: readonly Kind[] = [
  ['image/png', isPng, png],
  ['image/jpeg', isJpeg, (data) => {
    const jpeg = readJpeg(data);
    return jpeg && { width: jpeg.width, height: jpeg.height, dpi: jpeg.dpi, orientation: jpeg.orientation };
  }],
  ['image/gif', has(0, 'GIF8'), (data) => {
    const reader = new Reader(data, 6);
    return { width: reader.u16(), height: reader.u16() };
  }],
  ['image/bmp', isBmp, (data) => bitmap(readDibHeader(data.subarray(FILE_HEADER)))],
  ['image/webp', (data) => has(0, 'RIFF')(data) && has(8, 'WEBP')(data), webp],
  ['image/tiff', starts(0x49, 0x49, 42, 0), (data) => tags(data, 0x100, 0x101)],
  ['image/tiff', starts(0x4d, 0x4d, 0, 42), (data) => tags(data, 0x100, 0x101)],
  ['image/tiff', starts(0x49, 0x49, 43, 0, 8, 0), (data) => tags(data, 0x100, 0x101)], // larger than 4 GB, or could be
  ['image/tiff', starts(0x4d, 0x4d, 0, 43, 0, 8), (data) => tags(data, 0x100, 0x101)],
  ['image/vnd.ms-photo', starts(0x49, 0x49, 0xbc), (data) => ({ ...tags(data, 0xbc80, 0xbc81), ...photoDensity(data) })],
  ['image/avif', (data) => has(4, 'ftypavi')(data), heif],
  ['image/heic', (data) => has(4, 'ftyp')(data) && /^(hei|hev|mif|msf)/.test(ascii(data, 8, 3)), heif],
  ['image/x-emf', isEmf, (data) => drawing(readEmfHeader(data))],
  ['image/x-wmf', isWmf, (data) => {
    const header = readWmfHeader(data);
    return header ? drawing(header) : { vector: true };
  }],
  ['image/x-svm', isSvm, (data) => drawing(readSvmHeader(new Reader(data)))],
  ['image/x-eps', (data) => has(0, '%!PS-Adobe')(data) || starts(0xc5, 0xd0, 0xd3, 0xc6)(data), eps],
  ['application/gzip', starts(0x1f, 0x8b, 8), () => undefined],
  ['image/svg+xml', isSvg, svg],
  ['image/x-icon', (data) => (starts(0, 0, 1, 0)(data) || starts(0, 0, 2, 0)(data)) && data[4] !== 0 && data[5] === 0, icon],
  ['image/x-pict', isPict, (data) => drawing(readPictHeader(data))],
  ['image/x-pcx', (data) => data[0] === 10 && data[1]! <= 5 && data[2]! <= 1 && [1, 2, 4, 8].includes(data[3]!) && data.length > 128, (data) => {
    const [left, top, right, bottom, across, down] = new Reader(data, 4).list(6, 2, (reader) => reader.u16()) as [number, number, number, number, number, number];
    return { width: right - left + 1, height: bottom - top + 1, dpi: plausible(across, down) };
  }],
  ['image/bmp', isDib, (data) => bitmap(readDibHeader(data))], // without the file's header: `isBmp` tells
  ['image/x-tga', isTga, (data) => {
    const reader = new Reader(data, 12);
    return { width: reader.u16(), height: reader.u16() };
  }],
];

// Resolutions nobody can have meant are ignored.
const plausible = (x: number, y: number): readonly [number, number] | undefined => (x >= 10 && y >= 10 && x < 10000 && y < 10000 ? [x, y] : undefined);

const bitmap = ({ width, height, dpi }: DibHeader): Partial<PictureInfo> => ({ width: Math.abs(width), height: Math.abs(height), dpi: dpi && plausible(...dpi) });

function png(data: Uint8Array): Partial<PictureInfo> {
  const reader = new Reader(data, 16, data.length, false);
  const width = reader.u32(), height = reader.u32();
  let dpi: PictureInfo['dpi'], orientation: number | undefined;
  for (reader.skip(9); reader.left >= 8; ) {
    const length = reader.u32(), type = ascii(reader.bytes(4), 0, 4);
    if (type === 'IDAT' || length > reader.left) break;
    const chunk = reader.sub(length);
    if (type === 'pHYs' && length === 9 && data[chunk.start + 8] === 1) dpi = plausible(chunk.u32() * 0.0254, chunk.u32() * 0.0254);
    if (type === 'eXIf') orientation = readExif(chunk.bytes(length)).orientation;
    if (reader.left >= 4) reader.skip(4);
  }
  return { width, height, dpi, orientation };
}

function webp(data: Uint8Array): Partial<PictureInfo> {
  const reader = new Reader(data, 20), first = ascii(data, 12, 4);
  const three = () => reader.u16() | (reader.u8() << 16);
  if (first === 'VP8 ') return { width: reader.skip(6).u16() & 0x3fff, height: reader.u16() & 0x3fff };
  if (first === 'VP8L') {
    const bits = reader.skip(1).u32();
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return { width: (reader.skip(4), three() + 1), height: three() + 1 };
}

function tags(data: Uint8Array, width: number, height: number): Partial<PictureInfo> {
  const directory = readDirectory(data), { dpi, orientation } = resolutionOf(directory);
  return { width: directory.value(width, 0), height: directory.value(height, 0), dpi: dpi && plausible(...dpi), orientation };
}

function photoDensity(data: Uint8Array): Partial<PictureInfo> {
  const directory = readDirectory(data);
  return { dpi: plausible(directory.value(0xbc82, 0), directory.value(0xbc83, 0)) };
}

// Boxes within boxes, of which one has the size. Large pictures are made of tiles that have one as well, but smaller.
function heif(data: Uint8Array): Partial<PictureInfo> {
  const reader = new Reader(data, 0, Math.min(data.length, 1 << 16), false);
  let width = 0, height = 0, turns = 0;
  for (let at = 4; at + 16 <= reader.end; at++) {
    const box = data[at] === 0x69 ? ascii(data, at, 4) : '';
    if (box === 'irot') turns = data[at + 4]! & 3;
    if (box !== 'ispe') continue;
    const across = reader.seek(at + 8).u32(), down = reader.u32();
    if (across * down > width * height) [width, height] = [across, down];
  }
  return { width, height, orientation: [undefined, 8, 3, 6][turns] };
}

function icon(data: Uint8Array): Partial<PictureInfo> {
  const reader = new Reader(data, 4);
  const sizes = reader.list(reader.u16(), 16, () => {
    const width = reader.u8() || 256, height = reader.u8() || 256;
    reader.skip(14);
    return { width, height };
  });
  return sizes.reduce((largest, size) => (size.width > largest.width ? size : largest), { width: 0, height: 0 });
}

function eps(data: Uint8Array): Partial<PictureInfo> {
  const text = ascii(data, 0, Math.min(data.length, 1 << 16)), box = /%%BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/.exec(text)?.slice(1).map(Number);
  return box ? drawing({ width: box[2]! - box[0]!, height: box[3]! - box[1]! }) : { vector: true };
}

// ---- SVG: text, so in any encoding, and after any comments ----

const svgText = (data: Uint8Array): string => new TextDecoder(data[0] === 0xff || data[1] === 0 ? 'utf-16le' : data[0] === 0xfe ? 'utf-16be' : 'utf-8').decode(data.subarray(0, 1 << 16));
const SVG = /^\ufeff?\s*(?:<\?[^>]*>\s*|<!--(?:(?!-->)[^])*-->\s*|<!DOCTYPE[^[>]*(?:\[[^\]]*\]\s*)?>\s*)*<(?:\w+:)?svg\b([^>]*)/;

function isSvg(data: Uint8Array): boolean {
  let first = 0;
  while (first < 8 && [0, 9, 10, 13, 32, 0xef, 0xbb, 0xbf, 0xfe, 0xff].includes(data[first]!)) first++;
  return data[first] === 0x3c && SVG.test(svgText(data));
}

function svg(data: Uint8Array): Partial<PictureInfo> {
  const [, attributes = ''] = SVG.exec(svgText(data)) ?? [];
  const attribute = (name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)`).exec(attributes)?.[1];
  const box = attribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  const width = parseLength(attribute('width'), 'px'), height = parseLength(attribute('height'), 'px');
  const ratio = box[2]! > 0 && box[3]! > 0 ? box[2]! / box[3]! : undefined;
  // A length that is missing follows from the other one, or both are the view box's.
  if (width || height) return drawing({ width: width || height! * (ratio ?? 2), height: height || width! / (ratio ?? 2) });
  return { width: ratio ? box[2]! : 300, height: ratio ? box[3]! : 150, vector: true };
}

// With a width and height where it has none of its own but only a view box: some canvases draw nothing of it otherwise.
export function withSvgSize(data: Uint8Array): Uint8Array {
  const start = data[0] === 0xef ? 3 : 0, text = new TextDecoder('latin1').decode(data.subarray(start, start + (1 << 16))); // a byte is a character
  const [head, attributes = ''] = SVG.exec(text) ?? [], { width, height } = svg(data);
  if (!head || /\s(?:width|height)\s*=/.test(attributes)) return data;
  const at = start + head.length - attributes.length;
  return concat([data.subarray(0, at), new TextEncoder().encode(` width="${width}" height="${height}"`), data.subarray(at)]);
}

// ---- without a signature ----

function isTga(data: Uint8Array): boolean {
  if (data.length < 18) return false;
  if (ascii(data, data.length - 18, 16) === 'TRUEVISION-XFILE') return true;
  const [, colorMap, kind] = data as unknown as [number, number, number], depth = data[16]!, mapDepth = data[7]!;
  const indexed = kind === 1 || kind === 9;
  const isColor = (bits: number): boolean => [15, 16, 24, 32].includes(bits), gray = kind === 3 || kind === 11;
  return colorMap <= 1 && [1, 2, 3, 9, 10, 11].includes(kind) && (indexed ? colorMap === 1 && depth === 8 && isColor(mapDepth) : gray ? depth === 8 : isColor(depth))
    && (data[12]! | data[13]!) > 0 && (data[14]! | data[15]!) > 0;
}
