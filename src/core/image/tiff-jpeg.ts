// JPEG pictures inside of TIFF files. Every strip or tile is one, without the tables that all share. They are put back
// together without decoding them, strips even to a single picture: a JPEG may start afresh at any row of its squares.
import { concat } from '../package/bytes.ts';
import type { Media } from '../document/document.ts';
import { segments, type Segment } from './jpeg.ts';
import type { Directory } from './tiff-directory.ts';
import type { Block, Layout } from './tiff.ts';

const TABLES = 347, OLD_STREAM = 513, OLD_LENGTH = 514, OLD_RESTART = 515, OLD_TABLES = [519, 520, 521], SUBSAMPLING = 530;
const START = Uint8Array.of(0xff, 0xd8), END = Uint8Array.of(0xff, 0xd9);
const RESTART = 0xd0, SCAN = 0xda, QUANTIZATION = 0xdb, HUFFMAN = 0xc4, FRAME = 0xc0, INTERVAL = 0xdd, APP14 = 0xee;
const RGB = 2;
const MOST_BYTES = 1 << 28;
const OLD = 6;

const segment = (marker: number, ...body: number[]): Uint8Array => Uint8Array.of(0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
// Without this, three components are taken for YCbCr.
const AS_THEY_ARE = segment(APP14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0);

export interface Piece { readonly jpeg: Media; readonly block: Pick<Block, 'x' | 'y' | 'width' | 'height'> }

export function tiffJpeg(data: Uint8Array, directory: Directory, layout: Layout): Piece[] {
  const { width, height, blocks, photometric } = layout, whole = { x: 0, y: 0, width, height };
  if (!blocks.length) throw new RangeError('A TIFF without a picture');
  // Browsers take the four components of a JPEG for CMYK turned to its opposite, as Photoshop has it. In a TIFF it is not:
  // they would show a negative, and no picture is better than that.
  if (layout.samples > 3) throw new RangeError('CMYK in the JPEG of a TIFF');
  const parts = blocks.map(({ data: [part] }) => part!);
  if (layout.compression === OLD && !isStream(parts[0]!)) return [{ jpeg: jpeg(old(data, directory, layout, parts)), block: whole }];

  const shared = Uint8Array.from(directory.values(TABLES)), tables = isStream(shared) ? shared.subarray(2, ends(shared)) : new Uint8Array();
  // All strips may be the same piece of the file.
  if (parts.reduce((sum, part) => sum + part.length + tables.length, 0) > MOST_BYTES) throw new RangeError('More strips than there is time for');
  const streams = parts.map((part) => concat([START, ...(photometric === RGB && layout.samples === 3 ? [AS_THEY_ARE] : []), tables, isStream(part) ? part.subarray(2) : part]));
  const merged = streams.length > 1 && blocks.every((block) => block.x === 0 && block.width === width) ? merge(streams, width, height, blocks[0]!.height) : undefined;
  if (merged) return [{ jpeg: jpeg(merged), block: whole }];
  return streams.map((stream, i) => ({ jpeg: jpeg(stream), block: blocks[i]! }));
}

const jpeg = (data: Uint8Array): Media => ({ type: 'image/jpeg', data });
const isStream = (data: Uint8Array): boolean => data[0] === 0xff && data[1] === 0xd8;
const ends = (data: Uint8Array): number => (data.at(-2) === 0xff && data.at(-1) === 0xd9 ? data.length - 2 : data.length);

// Strips of the same kind as one picture, or nothing if they are not.
function merge(streams: readonly Uint8Array[], width: number, height: number, rows: number): Uint8Array | undefined {
  let header: Uint8Array | undefined, interval = 0;
  const scans: Uint8Array[] = [];
  for (const stream of streams) {
    const parts: Uint8Array[] = [];
    let last: Segment | undefined, restart = 0, perStrip = 0;
    for (const part of segments(stream)) {
      const { marker, body, start } = last = part;
      const bytes = stream.slice(start, start + 4 + body.length);
      if (marker === INTERVAL) {
        restart = (body[0]! << 8) | body[1]!;
        continue;
      }
      if (marker >= FRAME && marker < HUFFMAN) {
        if (marker > FRAME + 1) return undefined; // in several scans
        const sampling = Array.from({ length: body[5]! }, (_, i) => body[7 + i * 3]!), single = sampling.length === 1;
        const across = single ? 8 : 8 * Math.max(...sampling.map((both) => both >> 4)), down = single ? 8 : 8 * Math.max(...sampling.map((both) => both & 15));
        if (!across || !down || rows % down) return undefined;
        perStrip = Math.ceil(width / across) * (rows / down);
        bytes.set([height >> 8, height & 255, width >> 8, width & 255], 5);
      }
      parts.push(bytes);
    }
    if (last?.marker !== SCAN || !perStrip) return undefined;
    const head = concat(parts), every = restart || perStrip;
    if (every > 0xffff || perStrip % every || (header && (every !== interval || head.length !== header.length || head.some((byte, i) => byte !== header![i])))) return undefined;
    header = head;
    interval = every;
    scans.push(stream.subarray(last.start + 4 + last.body.length));
  }
  return assemble(header!, interval, scans);
}

// The header up to the scan's, which is its last segment, and the scans, with a mark after each of them.
function assemble(header: Uint8Array, interval: number, scans: readonly Uint8Array[]): Uint8Array {
  const parts = [START, segment(INTERVAL, interval >> 8, interval & 255), header];
  let marks = 0;
  for (const [i, scan] of scans.entries()) {
    const bytes = scan.slice();
    let to = 0;
    for (; to < bytes.length; to++) {
      if (bytes[to] !== 0xff) continue;
      const next = bytes[to + 1]!;
      if (next >= RESTART && next < RESTART + 8) bytes[to + 1] = RESTART + (marks++ & 7);
      else if (next !== 0) break;
    }
    parts.push(bytes.subarray(0, to));
    if (i < scans.length - 1) parts.push(Uint8Array.of(0xff, RESTART + (marks++ & 7)));
  }
  return concat([...parts, END]);
}

// TIFF 6.0 had another way, which everybody understood differently: a whole JPEG somewhere in the file, or only its
// beginning with the rest in the strips, or tables without any structure.
function old(data: Uint8Array, directory: Directory, { width, height, samples, blocks }: Layout, strips: readonly Uint8Array[]): Uint8Array {
  const at = directory.value(OLD_STREAM, 0), length = directory.value(OLD_LENGTH, 0);
  if (at && isStream(data.subarray(at))) {
    const stream = data.subarray(at, length ? at + length : data.length), scan = [...segments(stream)].find(({ marker }) => marker === SCAN);
    const headerEnd = scan ? scan.start + 4 + scan.body.length : ends(stream);
    return scan && stream.length > headerEnd + 16 ? stream : concat([stream.subarray(0, headerEnd), ...strips, END]);
  }
  const [quantizations, direct, alternating] = OLD_TABLES.map((tag) => directory.values(tag)) as [number[], number[], number[]];
  const huffman = (from: number): number[] => {
    const counts = [...data.subarray(from, from + 16)];
    return [...counts, ...data.subarray(from + 16, from + 16 + counts.reduce((sum, count) => sum + count, 0))];
  };
  const [subX = 2, subY = 2] = samples > 1 ? directory.values(SUBSAMPLING) : [1, 1];
  const components = Array.from({ length: samples }, (_, i) => i);
  const across = Math.ceil(width / (8 * subX)), interval = directory.value(OLD_RESTART, 0) || across * Math.ceil(blocks[0]!.height / (8 * subY));
  return assemble(concat([
    ...components.flatMap((i) => [
      segment(QUANTIZATION, i, ...data.subarray(quantizations[i]!, quantizations[i]! + 64)),
      segment(HUFFMAN, i, ...huffman(direct[i]!)),
      segment(HUFFMAN, 16 + i, ...huffman(alternating[i]!)),
    ]),
    segment(FRAME, 8, height >> 8, height & 255, width >> 8, width & 255, samples, ...components.flatMap((i) => [i + 1, i ? 0x11 : (subX << 4) | subY, i])),
    segment(SCAN, samples, ...components.flatMap((i) => [i + 1, (i << 4) | i]), 0, 63, 0),
  ]), interval, strips);
}
