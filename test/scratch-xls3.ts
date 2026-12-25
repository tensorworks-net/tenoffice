import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import { Records } from '../src/sheets/xls/records.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const [wanted = '1017'] = process.argv.slice(2), type = parseInt(wanted, 16), seen = new Map<string, number>();
for (const { path, format } of await corpus()) {
  if (format !== 'xls') continue;
  try {
    const storage = readCfb(new Uint8Array(readFileSync(join(LAB, 'corpus', path)))), stream = readStream(storage, 'Workbook');
    if (!stream) continue;
    const records = new Records(stream);
    while (records.move()) if (records.number === type) { const hex = Buffer.from(records.data.subarray(records.at, records.end)).toString('hex'); seen.set(hex, (seen.get(hex) ?? 0) + 1); }
  } catch { /* another time */ }
}
for (const [hex, count] of [...seen].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(count, hex.slice(0, 200));
