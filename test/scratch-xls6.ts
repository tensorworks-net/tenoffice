import { readFileSync } from 'node:fs';
import { isCfb, readCfb, readStream } from '../src/core/package/cfb.ts';
import { RECORD, Records } from '../src/sheets/xls/records.ts';
import { findDocuments } from '../tools/documents.ts';
const [wanted = '', most = '80'] = process.argv.slice(2), [found] = await findDocuments(wanted);
const data = new Uint8Array(readFileSync(found!.path)), stream = isCfb(data) ? ['Workbook', 'Book'].map((name) => readStream(readCfb(data), name)).find(Boolean)! : data;
const records = new Records(stream), names = new Map(Object.entries(RECORD).map(([name, code]) => [code as number, name]));
let line = '', last = '', count = 0;
for (let i = 0; i < Number(most) && records.move(); i++) {
  const name = `${names.get(records.type) ?? '?'}(${records.number.toString(16)})`;
  if (name === last) { count++; continue; }
  if (count) line += `×${count + 1}`;
  line += ` ${name}`; last = name; count = 0;
}
console.log(line);
