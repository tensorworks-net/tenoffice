import { readFileSync } from 'node:fs';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import { C } from '../src/sheets/xls/chart/records.ts';
import { RECORD, Records } from '../src/sheets/xls/records.ts';
import { findDocuments } from '../tools/documents.ts';
const [wanted = '', nth = '1', most = '200'] = process.argv.slice(2), [found] = await findDocuments(wanted), stream = readStream(readCfb(new Uint8Array(readFileSync(found!.path))), 'Workbook')!;
const names = new Map([...Object.entries(RECORD), ...Object.entries(C)].map(([name, code]) => [code as number, name])), records = new Records(stream);
let charts = 0, depth = 0, shown = 0;
console.log(found!.path);
while (records.move()) {
  if (records.type === RECORD.BOF && records.view.getUint16(records.at + 2, true) === 0x20) charts++;
  if (charts !== Number(nth)) continue;
  if (records.type === C.End) depth--;
  if (records.type !== C.Begin && records.type !== C.End) console.log(`${'  '.repeat(depth)}${records.number.toString(16)} ${names.get(records.type) ?? '?'} ${records.end - records.at}: ${Buffer.from(records.data.subarray(records.at, Math.min(records.end, records.at + 90))).toString('hex').replace(/(..)/g, '$1 ')}`);
  if (records.type === C.Begin) depth++;
  if (records.type === RECORD.EOF || ++shown > Number(most)) break;
}
