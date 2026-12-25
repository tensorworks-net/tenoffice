// The first picture of a GIF (GIF87a, GIF89a), for the few places where its pixels matter: Word keeps pattern fills as
// GIFs of 8 × 8. To show one, browsers can do it themselves.
import { createRaster, type Raster } from './raster.ts';

export function decodeGif(data: Uint8Array): Raster {
  if (String.fromCharCode(...data.subarray(0, 3)) !== 'GIF') throw new Error('Not a GIF');
  const word = (at: number): number => (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8);
  const width = word(6), height = word(8), flags = data[10] ?? 0;
  let at = 13, colors = 13, count = 0, transparent = -1;
  if (flags & 128) { count = 2 << (flags & 7); at += count * 3; }
  const raster = createRaster(width, height), { data: into } = raster;
  const skipBlocks = (): void => { while (at < data.length && data[at]) at += data[at]! + 1; at++; };
  for (;;) {
    const kind = data[at++];
    if (kind === 0x21) {                   // an extension; the graphic control has the color that is not there
      if (data[at] === 0xf9 && (data[at + 2] ?? 0) & 1) transparent = data[at + 5] ?? -1;
      at++;
      skipBlocks();
    } else if (kind === 0x2c) break;
    else throw new Error('A GIF without a picture');
  }
  const left = word(at), top = word(at + 2), across = word(at + 4), down = word(at + 6), local = data[at + 8] ?? 0;
  at += 9;
  if (local & 128) { colors = at; count = 2 << (local & 7); at += count * 3; }
  const smallest = data[at++] ?? 2, blocks: number[] = [];
  while (at < data.length && data[at]) { for (let i = 1; i <= data[at]!; i++) blocks.push(data[at + i] ?? 0); at += data[at]! + 1; }
  const pixels = unpack(blocks, smallest, across * down), rows = local & 64 ? interlaced(down) : undefined;
  pixels.forEach((index, i) => {
    const x = left + (i % across), row = Math.floor(i / across), y = top + (rows ? rows[row]! : row);
    if (x >= width || y >= height || index === transparent || index >= count) return;
    const to = (y * width + x) * 4;
    into.set(data.subarray(colors + index * 3, colors + index * 3 + 3), to);
    into[to + 3] = 255;
  });
  return raster;
}

// LZW with codes that grow from `smallest` + 1 bits to 12, the lowest bits first.
function unpack(bytes: readonly number[], smallest: number, most: number): number[] {
  const clear = 1 << Math.min(smallest, 11), end = clear + 1, pixels: number[] = [];
  let table: number[][] = [], size = smallest + 1, before: number[] | undefined, bits = 0, held = 0;
  const reset = (): void => { table = Array.from({ length: end + 1 }, (_, i) => (i < clear ? [i] : [])); size = smallest + 1; before = undefined; };
  reset();
  for (const byte of bytes) {
    held |= byte << bits;
    bits += 8;
    while (bits >= size) {
      const code = held & ((1 << size) - 1);
      held >>= size;
      bits -= size;
      if (code === end || pixels.length >= most) return pixels.slice(0, most);
      if (code === clear) { reset(); continue; }
      const entry = table[code] ?? (before && [...before, before[0]!]);
      if (!entry) return pixels;           // damaged: what there is so far
      pixels.push(...entry);
      if (before && table.length < 4096) table.push([...before, entry[0]!]);
      if (table.length === 1 << size && size < 12) size++;
      before = entry;
    }
  }
  return pixels.slice(0, most);
}

// The rows come as every eighth, then those between.
const interlaced = (height: number): number[] => [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([from, step]) =>
  Array.from({ length: Math.max(0, Math.ceil((height - from!) / step!)) }, (_, i) => from! + i * step!));
