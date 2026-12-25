// The simple ways pictures are packed: repeated bytes, and LZW as TIFF has it. Each stops when it has what is expected
// or the data ends; what is missing stays 0.

// PackBits: a count of bytes to copy, or a negative one of times to repeat the next. `size` is of a unit in bytes: QuickDraw
// packs 16 bit pixels two bytes at a time.
export function packBits(data: Uint8Array, length: number, size = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  for (let at = 0, to = 0; at < data.length && to < length; ) {
    const count = data[at++]!;
    if (count < 128) {
      const some = data.subarray(at, at + Math.min((count + 1) * size, length - to));
      out.set(some, to);
      at += (count + 1) * size;
      to += (count + 1) * size;
    } else if (count > 128) {
      for (let i = 0; i < (257 - count) * size && to < length; i++) out[to++] = data[at + (i % size)]!;
      at += size;
    }
  }
  return out;
}

const CLEAR = 256, END = 257, FIRST = 258, LONGEST = 12;

export function lzw(data: Uint8Array, length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  // Some of the first programs wrote the bits the other way round, and used the longer codes one later.
  const old = data[0] === 0 && (data[1]! & 1) === 1, early = old ? 0 : 1;
  // Every string is one that is in the output already, and the byte after it.
  const starts = new Int32Array(1 << LONGEST), lengths = new Int32Array(1 << LONGEST);
  let next = FIRST, width = 9, hold = 0, bits = 0, at = 0, to = 0;
  let last = -1, lastLength = 0;           // where the string before was put
  while (to < length) {
    while (bits < width && at < data.length) {
      hold = old ? hold | (data[at++]! << bits) : ((hold << 8) | data[at++]!) & 0xffffff;
      bits += 8;
    }
    if (bits < width) break;
    const code = (old ? hold : hold >> (bits - width)) & ((1 << width) - 1);
    if (old) hold >>= width;
    bits -= width;
    if (code === END) break;
    if (code === CLEAR) {
      next = FIRST;
      width = 9;
      last = -1;
      continue;
    }
    if (code > next || (code === next && last < 0)) break; // damaged
    const start = to, known = code < CLEAR ? 1 : code < next ? lengths[code]! : lastLength + 1;
    if (code < CLEAR) out[to++] = code;
    else for (let i = 0, from = code < next ? starts[code]! : last; i < known && to < length; i++) out[to++] = out[from + i]!;
    if (last >= 0 && next < 1 << LONGEST) {
      starts[next] = last;
      lengths[next++] = lastLength + 1;
    }
    last = start;
    lastLength = known;
    if (next + early >= 1 << width && width < LONGEST) width++;
  }
  return out;
}
