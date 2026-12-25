// What the head of files before Word 97 says, next to what the text there looks like.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { isCfb, readCfb, readStream } from '../../src/core/package/cfb.ts';
for (const { path, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  try {
    const file = readFileSync(join(LAB, 'corpus', path)), main = isCfb(file) ? readStream(readCfb(file), 'WordDocument') : new Uint8Array(file);
    if (!main || main.length < 0x200) continue;
    const v = new DataView(main.buffer, main.byteOffset, main.length), nFib = v.getUint16(2, true);
    if (nFib >= 0xc0) continue;
    const u32 = (at: number): number => v.getUint32(at, true), fcMin = u32(0x18), fcMac = u32(0x1c);
    const text = (at: number, n: number): string => String.fromCharCode(...main.subarray(at, at + n)).replace(/[^\x20-\x7e]/g, '.');
    console.log(`${path.split('/').slice(-3).join('/')} ident ${v.getUint16(0, true).toString(16)} nFib ${nFib} flags ${v.getUint16(10, true).toString(16)} size ${main.length} fcMin ${fcMin} fcMac ${fcMac} counts@34 ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => u32(0x34 + 4 * i))} stsh ${u32(0x58 + 8)},${u32(0x5c + 8)} | ${text(fcMin, 40)}`);
  } catch (error) { console.log(path, String(error).slice(0, 80)); }
}
