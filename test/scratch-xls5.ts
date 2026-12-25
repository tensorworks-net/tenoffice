import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCfb, readCfb, readStream } from '../src/core/package/cfb.ts';
import { isBof, Records } from '../src/sheets/xls/records.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const wanted = Number(process.argv[2] ?? 0x5d), most = Number(process.argv[3] ?? 40), seen = new Map<string, number>(), shown: string[] = [];
for (const { path, format } of await corpus()) {
  if (format !== 'xls' && format !== 'xlt') continue;
  try {
    const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path))), stream = isCfb(data) ? ['Workbook', 'Book'].map((name) => readStream(readCfb(data), name)).find(Boolean) : data;
    if (!stream) continue;
    const records = new Records(stream);
    records.move();
    const version = records.number === 0x809 ? records.view.getUint16(records.at, true) : records.number;
    if (!isBof(records.number) || version === 0x600) continue;
    while (records.move()) {
      if (records.type === 0x2f) break;
      if (records.type !== wanted) continue;
      const kind = `${version.toString(16)} ${wanted === 0x5d ? records.view.getUint16(records.at + (version === 0x500 ? 4 : 4), true) : ''}`;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      if (seen.get(kind)! <= 2) shown.push(`${path.slice(-40)} ${kind} len ${records.end - records.at} next ${records.following.toString(16)}: ${Buffer.from(records.data.subarray(records.at, Math.min(records.end, records.at + 260))).toString('hex').replace(/(..)/g, '$1 ')}`);
    }
  } catch {}
}
console.log(seen); console.log(shown.slice(0, most).join('\n'));
