// Damage to a binary drawing of Visio. Its one stream holds packed parts, and pointers to them in other packed parts: damage to
// the stream as it is would seldom get further than to the unpacking. So a part is unpacked, damaged and put behind all others,
// and with it those that lead to it, for these are changed as well.
import { concat } from '../../src/core/ole/records.ts';
import { chunksIn, isOld, type Chunk } from '../../src/visio/vsd/chunks.ts';
import { readContainer, viewOf, type Part, type Pointer } from '../../src/visio/vsd/container.ts';
import { pick, type Dice } from '../../test/dice.ts';
import { damageRecords, type RecordFormat } from './records.ts';

const ROOT = 0x24, COMPRESSED = 2, HEAD = 19, LENGTH = 7; // the length is in the last seven bytes of a head

// The records of a part. What comes after the data of one is taken for the beginning of the next one's head.
const chunksOf = (version: number): RecordFormat => ({
  of: /^VisioDocument$/,
  split(data) {
    const flat = (some: readonly Chunk[]): Chunk[] => some.flatMap((one) => [one, ...flat(one.children)]);
    let end = 0;
    return flat(chunksIn(data, version)).map((chunk) => {
      const start = chunk.data.byteOffset - data.byteOffset, head = data.subarray(Math.min(end, start - HEAD), start);
      end = start + chunk.data.length;
      return { type: chunk.type, head, data: chunk.data };
    });
  },
  headOf({ head, data }) {
    const out = head.slice();
    viewOf(out).setUint32(out.length - LENGTH, data.length, true);
    return out;
  },
});

interface Work { readonly roll: Dice; readonly say: (what: string) => void }

export function damageDrawing(data: Uint8Array, { roll, say }: Work, damageBytes: (data: Uint8Array, work: Work) => Uint8Array): Uint8Array {
  const { version, root, open } = readContainer(data), way: { part: Part; pointer: Pointer }[] = [];
  let part: Part | undefined = root;
  const first = viewOf(data), isOldOne = isOld(version);
  let pointer: Pointer = { type: root.type, format: isOldOne ? first.getUint16(ROOT + 2, true) : first.getUint16(ROOT + 16, true), offset: first.getUint32(ROOT + 8, true), length: first.getUint32(ROOT + 12, true) };
  while (part) {
    way.push({ part, pointer });
    const next: Pointer[] = part.parts.filter(({ length }) => length > 0);
    if (!next.length || !roll(6)) break;
    pointer = pick(roll, next);
    part = open(pointer);
  }
  const last = way.at(-1)!, what = (text: string): void => say(`part ${way.map(({ part }) => part.type.toString(16)).join('/')}: ${text}`);
  let changed = last.part.isStream && !isOldOne && roll(6) ? damageRecords(last.part.data, chunksOf(version), { roll, say: what }) : damageBytes(last.part.data, { roll, say: what });
  let out = data.slice();
  for (let i = way.length - 1; i >= 0; i--) {
    const { pointer: old } = way[i]!, offset = out.length;
    out = concat([out, changed]);
    const holder: Uint8Array = i ? way[i - 1]!.part.data.slice() : out, at = i ? placeOf(holder, old) : ROOT + 8;
    if (at < 0) return out;
    const view = viewOf(holder);
    view.setUint32(at, offset, true);
    view.setUint32(at + 4, changed.length, true);
    view.setUint16(isOldOne ? at - 6 : at + 8, old.format & ~COMPRESSED, true);
    changed = holder;
  }
  return out;
}

// Where in a part a pointer has its two numbers.
function placeOf(data: Uint8Array, { offset, length }: Pointer): number {
  const view = viewOf(data);
  for (let at = 0; at + 10 <= data.length; at++) if (view.getUint32(at, true) === offset && view.getUint32(at + 4, true) === length) return at;
  return -1;
}
