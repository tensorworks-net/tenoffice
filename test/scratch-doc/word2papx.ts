import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
const data = readFileSync(join(LAB, 'corpus', process.argv[2]!));
const seen = new Map<string, number>();
for (const [index, kind] of [[13, 'papx'], [12, 'chpx']] as const) {
  const at = 0x58 + index * 6, fc = data.readUInt32LE(at), cb = data.readUInt16LE(at + 4), n = (cb - 4) / 6;
  for (let i = 0; i < n; i++) {
    const page = data.readUInt16LE(fc + (n + 1) * 4 + i * 2), own = data.subarray(page * 512, page * 512 + 512), count = own[511]!;
    if ((count + 1) * 4 + count > 511) { console.log('bad page', page, count); continue; }
    for (let k = 0; k < count; k++) {
      const place = own[(count + 1) * 4 + k]! * 2;
      if (!place) continue;
      const size = kind === 'papx' ? own[place]! * 2 : own[place]!, from = own.readUInt32LE(k * 4), to = own.readUInt32LE(k * 4 + 4);
      const text = data.subarray(Math.max(from, to - 14), to).toString('latin1').replace(/[^\x20-\x7e]/g, (c) => `<${c.charCodeAt(0).toString(16)}>`);
      const key = `${kind} ${own.subarray(place + 1, place + 1 + size).toString('hex')}`;
      if (!seen.has(key)) console.log(key.slice(0, 330), '   ', text);
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
}
