import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
for (const path of ['poi/test-data/document/word2.doc', 'libreoffice/sw/qa/core/data/ww5/pass/hang-3.doc', 'libreoffice/sw/qa/core/data/ww5/pass/hang-1.doc', 'libreoffice/sw/qa/core/data/ww5/pass/crash-3.doc']) {
  const data = readFileSync(join(LAB, 'corpus', path)), at = data.readUInt32LE(0x5e), size = data.readUInt16LE(0x62);
  console.log(path, at, size, '\n ', data.subarray(at, at + size).toString('hex'));
  const h = data.readUInt32LE(0x9a), n = data.readUInt16LE(0x9e); console.log('  headers', data.subarray(h, h + n).toString('hex'), JSON.stringify(data.subarray(0x1833 - 0, 0x1833).toString()));
  const start = data.readUInt32LE(24), main = data.readInt32LE(0x34); if (path.includes('word2')) console.log(JSON.stringify(data.subarray(start + main, start + main + 330).toString('latin1')));
}
