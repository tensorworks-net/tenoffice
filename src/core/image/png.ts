// PNG: writing pixels as one, taking one apart (the PDF writer embeds the compressed data as it is where it can), and
// decoding it.
import { entryOf, setEntry } from '../entries.ts';
import { concat } from '../package/bytes.ts';
import { crc32 } from '../package/checksum.ts';
import { zlib } from '../package/deflate.ts';
import { unzlibSome } from '../package/inflate.ts';
import { isPng, SIGNATURE } from './png-header.ts';
import { checkSize, createRaster, pixelsOf, type Raster } from './raster.ts';
import { Reader } from './reader.ts';
import { atOnce, inSlices, nextSlice, type Steps } from './slices.ts';

export { isPng };

// The color types, and how many values a pixel has in each.
const GRAY = 0, RGB = 2, PALETTE = 3, GRAY_ALPHA = 4, RGBA = 6;
const CHANNELS: Readonly<Record<number, number>> = { [GRAY]: 1, [RGB]: 3, [PALETTE]: 1, [GRAY_ALPHA]: 2, [RGBA]: 4 };

// ---- writing ----

export const encodePng = (raster: Raster): Uint8Array<ArrayBuffer> => {
  const { header, rows } = atOnce(rowsOf(raster));
  return assemble(header, zlib(rows, 'fast'));
};

// The same without holding up the page. The browser compresses faster than we do.
export async function encodePngInSlices(raster: Raster): Promise<Uint8Array<ArrayBuffer>> {
  const { header, rows } = await inSlices(rowsOf(raster));
  if (rows.length < 1 << 16 || typeof CompressionStream === 'undefined') return assemble(header, zlib(rows, 'fast'));
  const { readable, writable } = new CompressionStream('deflate'), PART = 1 << 17;
  const compressed = new Response(readable).arrayBuffer(), writer = writable.getWriter();
  for (let at = 0; at < rows.length; at += PART) {
    await writer.write(rows.subarray(at, at + PART));
    await nextSlice();
  }
  await writer.close();
  return assemble(header, new Uint8Array(await compressed));
}

const assemble = (header: Uint8Array, compressed: Uint8Array): Uint8Array<ArrayBuffer> =>
  concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))]);

// In the smallest layout that holds the picture: a black and white scan takes a bit for each pixel, not four bytes.
function* rowsOf(raster: Raster): Steps<{ header: Uint8Array; rows: Uint8Array<ArrayBuffer> }> {
  const { width, height, data } = raster, { type, depth } = yield* layoutOf(raster);
  const channels = CHANNELS[type]!;
  const stride = Math.ceil((width * channels * depth) / 8);
  const rows = new Uint8Array((stride + 1) * height); // each has its filter in front
  for (let y = 0, from = 0; y < height; y++) {
    let to = y * (stride + 1) + 1;
    if (depth === 1) for (let x = 0; x < width; x++, from += 4) rows[to + (x >> 3)]! |= (data[from]! & 0x80) >> (x & 7);
    else for (let x = 0; x < width; x++, from += 4) for (let i = 0; i < channels; i++) rows[to++] = data[from + i]!;
    if (y % 32 === 31) yield;
  }
  if (depth === 8) yield* filterRows(rows, stride, channels);

  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = depth;
  header[9] = type;
  return { header, rows };
}

function* layoutOf(raster: Raster): Steps<{ type: number; depth: number }> {
  const pixels = pixelsOf(raster), OPAQUE = 0xff << 24, WHITE = -1;
  let gray = true, twoTone = true;
  for (let at = 0; at < pixels.length; at++) {
    const pixel = pixels[at]!;
    if ((at & 0xfffff) === 0xfffff) yield;
    if (pixel >>> 24 !== 255) return { type: RGBA, depth: 8 };
    if (gray && (pixel ^ (pixel >> 8)) & 0xffff) gray = false;
    if (twoTone && pixel !== OPAQUE && pixel !== WHITE) twoTone = false;
  }
  return gray ? { type: GRAY, depth: twoTone ? 1 : 8 } : { type: RGB, depth: 8 };
}

// Replaces each row by its differences to the pixels on the left or above, where those are smaller numbers. From the
// bottom up and from right to left, so that what is subtracted is still there. A few hundred bytes of a row tell enough.
function* filterRows(rows: Uint8Array, stride: number, channels: number): Steps<void> {
  const size = (value: number) => Math.abs((value << 24) >> 24), step = Math.max(1, Math.floor(stride / 400) | 1);
  for (let start = rows.length - stride, row = 0; start > 0; start -= stride + 1) {
    if (row++ % 32 === 31) yield;
    const above = start - stride - 1;
    let plain = 0, left = 0, up = 0;
    for (let i = 0; i < stride; i += step) {
      const value = rows[start + i]!;
      plain += size(value);
      left += size(value - (i < channels ? 0 : rows[start + i - channels]!));
      up += size(value - (above < 0 ? 0 : rows[above + i]!));
    }
    if (plain <= left && plain <= up) continue;
    const from = up < left ? above : start - channels;
    rows[start - 1] = up < left ? 2 : 1;
    for (let i = stride - 1, first = up < left ? 0 : channels; i >= first; i--) rows[start + i]! -= rows[from + i]!;
  }
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i);
  bytes.set(data, 8);
  view.setUint32(data.length + 8, crc32(bytes.subarray(4, data.length + 8)));
  return bytes;
}

// ---- reading ----

export interface Png {
  readonly width: number;
  readonly height: number;
  readonly depth: number;                  // bits of a value: 1, 2, 4, 8 or 16
  readonly type: number;                   // 0 gray, 2 RGB, 3 palette, 4 gray and alpha, 6 RGB and alpha
  readonly channels: number;
  readonly interlaced: boolean;
  readonly palette?: Uint8Array;           // red, green, blue
  readonly transparency?: Uint8Array;      // the alpha of the palette's colors, or the one transparent color, 16 bits a value
  readonly profile?: Uint8Array;           // of its colors: a name, a zero, another, and the profile, compressed
  readonly data: Uint8Array;               // the rows, filtered and compressed (zlib)
}

export function readPng(data: Uint8Array): Png {
  const reader = new Reader(data, 8, data.length, false);
  const chunks: Record<string, Uint8Array> = {};
  const parts: Uint8Array[] = [];
  while (reader.left >= 8) {
    const length = reader.u32(), type = String.fromCharCode(...reader.bytes(4));
    const body = reader.bytes(Math.min(length, reader.left)); // the last one may be cut short
    if (type === 'IEND') break;
    if (type === 'IDAT') parts.push(body);
    else setEntry(chunks, type, entryOf(chunks, type) ?? body);
    if (reader.left >= 4) reader.skip(4);
  }
  const header = new Reader(chunks.IHDR ?? new Uint8Array(0), 0, 13, false);
  const width = header.u32(), height = header.u32(), depth = header.u8(), type = header.u8();
  const interlaced = header.skip(2).u8() === 1;
  const channels = CHANNELS[type];
  checkSize(width, height);
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || (depth < 8 && channels > 1)) throw new RangeError('Not a PNG');
  return { width, height, depth, type, channels, interlaced, palette: chunks.PLTE, transparency: chunks.tRNS, profile: chunks.iCCP, data: concat(parts) };
}

// Where the pixels of each of the seven passes of an interlaced picture are: first column and row, steps across and down.
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

export function decodePng(data: Uint8Array): Raster {
  const png = readPng(data);
  const { width, height, channels, depth, interlaced } = png;
  const passes = (interlaced ? PASSES : [[0, 0, 1, 1]] as const).map(([left, top, across, down]) => {
    const columns = Math.ceil((width - left) / across), lines = Math.ceil((height - top) / down);
    return { left, top, across, down, columns, lines, stride: Math.ceil((columns * channels * depth) / 8) };
  }).filter(({ columns, lines }) => columns > 0 && lines > 0);
  // If it is cut off, or damaged from somewhere on, the rows before that are shown, as browsers do.
  const rows = unzlibSome(png.data, passes.reduce((sum, { stride, lines }) => sum + (stride + 1) * lines, 0));
  if (!rows.length) throw new RangeError('A picture without pixels');
  const raster = createRaster(width, height);
  let at = 0;
  for (const { left, top, across, down, columns, lines, stride } of passes) {
    unfilter(rows.subarray(at, at += (stride + 1) * lines), stride, Math.max(1, (channels * depth) >> 3));
    for (let line = 0; line < lines; line++) {
      const row = rows.subarray(at - (stride + 1) * (lines - line) + 1);
      if (row.length < stride) break;
      paintRow(png, row, columns, raster.data, ((top + line * down) * width + left) * 4, across * 4);
    }
  }
  return raster;
}

// Undoes the filter of each row. `step` is how far back the pixel on the left is.
function unfilter(rows: Uint8Array, stride: number, step: number): void {
  for (let start = 1; start < rows.length; start += stride + 1) {
    const filter = rows[start - 1]!, end = Math.min(start + stride, rows.length);
    if (filter === 0) continue;
    const first = start === 1;
    for (let at = start; at < end; at++) {
      const left = at - step >= start ? rows[at - step]! : 0;
      const up = first ? 0 : rows[at - stride - 1]!;
      if (filter === 1) rows[at]! += left;
      else if (filter === 2) rows[at]! += up;
      else if (filter === 3) rows[at]! += (left + up) >> 1;
      else if (filter === 4) {
        const corner = first || at - step < start ? 0 : rows[at - stride - 1 - step]!;
        const byLeft = Math.abs(up - corner), byUp = Math.abs(left - corner), byCorner = Math.abs(left + up - 2 * corner);
        rows[at]! += byLeft <= byUp && byLeft <= byCorner ? left : byUp <= byCorner ? up : corner;
      }
    }
  }
}

function paintRow({ type, depth, channels, palette, transparency }: Png, row: Uint8Array, columns: number, out: Uint8Array, to: number, step: number): void {
  const most = (1 << depth) - 1;
  const value = (i: number): number =>
    depth === 8 ? row[i]! : depth === 16 ? (row[2 * i]! << 8) | row[2 * i + 1]! : (row[(i * depth) >> 3]! >> (8 - depth - ((i * depth) & 7))) & most;
  const byte = (value: number): number => (depth === 8 ? value : depth === 16 ? value >> 8 : (value * 255) / most);
  const key = transparency && type !== PALETTE ? Array.from({ length: channels }, (_, i) => (transparency[2 * i]! << 8) | transparency[2 * i + 1]!) : undefined;
  for (let x = 0, i = 0; x < columns; x++, i += channels, to += step) {
    const first = value(i);
    if (type === PALETTE) {
      out[to] = palette?.[3 * first] ?? 0;
      out[to + 1] = palette?.[3 * first + 1] ?? 0;
      out[to + 2] = palette?.[3 * first + 2] ?? 0;
      out[to + 3] = transparency?.[first] ?? 255;
      continue;
    }
    const color = channels > 2;
    out[to] = byte(first);
    out[to + 1] = color ? byte(value(i + 1)) : out[to]!;
    out[to + 2] = color ? byte(value(i + 2)) : out[to]!;
    out[to + 3] = channels % 2 === 0 ? byte(value(i + channels - 1)) : key?.every((part, k) => value(i + k) === part) ? 0 : 255;
  }
}
