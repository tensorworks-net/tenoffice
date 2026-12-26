// Snappy, as Apple uses it in its .iwa files: blocks with a byte 0 and three bytes of length before each, and none of the marks and
// checksums that Snappy's own files have. A block is a length, and then pieces that are either new bytes or a copy of earlier ones.
import { DamagedError } from '../error.ts';
import { mostFrom } from '../package/inflate.ts';

const damaged = (): DamagedError => new DamagedError('A compressed part is damaged');

// The length that a block says it unpacks to, and where its pieces begin.
function lengthOf(data: Uint8Array, at: number, end: number): readonly [length: number, at: number] {
  let length = 0;
  for (let shift = 0; shift < 35 && at < end; shift += 7) {
    const byte = data[at++]!;
    length += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [length, at];
  }
  throw damaged();
}

function unpack(data: Uint8Array, at: number, end: number, out: Uint8Array, start: number, stop: number): void {
  let to = start;
  while (at < end) {
    const tag = data[at++]!, kind = tag & 3;
    if (kind === 0) {
      let length = tag >> 2;
      if (length >= 60) {
        const bytes = length - 59;
        if (at + bytes > end) throw damaged();
        length = 0;
        for (let i = 0; i < bytes; i++) length += data[at++]! * 2 ** (8 * i);
      }
      length++;
      if (at + length > end || to + length > stop) throw damaged();
      out.set(data.subarray(at, at + length), to);
      at += length;
      to += length;
      continue;
    }
    const bytes = kind === 3 ? 4 : kind;
    if (at + bytes > end) throw damaged();
    const length = kind === 1 ? ((tag >> 2) & 7) + 4 : (tag >> 2) + 1;
    let back = kind === 1 ? (tag >> 5) << 8 : 0;
    for (let i = 0; i < bytes; i++) back += data[at++]! * 2 ** (8 * i);
    if (!back || back > to - start || to + length > stop) throw damaged();
    for (let i = 0; i < length; i++, to++) out[to] = out[to - back]!; // it may go on into what it copies
  }
  if (to !== stop) throw damaged();
}

export function unpackIwa(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const blocks: { at: number; end: number; length: number }[] = [], most = mostFrom(data.length);
  let whole = 0;
  for (let at = 0; at + 4 <= data.length;) {
    const end = at + 4 + (data[at + 1]! | (data[at + 2]! << 8) | (data[at + 3]! << 16));
    if (data[at] !== 0 || end > data.length) throw damaged();
    const [length, from] = lengthOf(data, at + 4, end);
    if ((whole += length) > most) throw damaged();
    blocks.push({ at: from, end, length });
    at = end;
  }
  const out = new Uint8Array(whole);
  let to = 0;
  for (const { at, end, length } of blocks) { unpack(data, at, end, out, to, to + length); to += length; }
  return out;
}
