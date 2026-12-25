import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { readCfb, readStream } from '../../src/core/package/cfb.ts';
for (const { path, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  const data = readFileSync(join(LAB, 'corpus', path));
  let main: Uint8Array | undefined = data;
  try { if (data[0] === 0xd0) main = readStream(readCfb(data), 'WordDocument'); } catch { continue; }
  if (!main || main.length < 68) continue;
  const flags = main[10]! | (main[11]! << 8), nFib = main[2]! | (main[3]! << 8);
  if (flags & 0x100) console.log(path, 'nFib', nFib, flags & 0x8000 ? 'XOR' : 'rc4', Buffer.from(main.subarray(14, 18)).toString('hex'));
}
