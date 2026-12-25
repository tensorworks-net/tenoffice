// Shows the records of an xls:  ./dev node test/xls.records.ts <part of a path> [number in hex, or -] [most] [sheet stream
// position]
import { readFileSync } from 'node:fs';
import { isCfb, readCfb, readStream } from '../src/core/package/cfb.ts';
import { openWorkbook } from '../src/core/package/crypto/binary.ts';
import { RECORD, Records } from '../src/core/ole/biff/records.ts';
import { findDocuments } from '../tools/documents.ts';

const [wanted = '', number = '-', most = '20'] = process.argv.slice(2), [found] = await findDocuments(wanted);
const data = new Uint8Array(readFileSync(found!.path));
const stream = isCfb(data) ? ['Workbook', 'Book'].map((name) => readStream(readCfb(data), name)).find(Boolean)! : data;
const decrypt = openWorkbook(stream, found!.password), records = new Records(decrypt ? decrypt(stream) : stream);
const names = new Map(Object.entries(RECORD).map(([name, code]) => [code as number, name]));
console.log(found!.path);
for (let shown = 0; shown < Number(most) && records.move();) {
  if (number !== '-' && !number.split(',').some((one) => records.number === parseInt(one, 16))) continue;
  shown++;
  console.log(`${(records.at - 4).toString(16)} ${records.number.toString(16)} ${names.get(records.type) ?? '?'} ${records.end - records.at}: ${Buffer.from(records.data.subarray(records.at, Math.min(records.end, records.at + 120))).toString('hex').replace(/(..)/g, '$1 ')}`);
}
