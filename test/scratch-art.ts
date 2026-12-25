import { readFileSync } from 'node:fs';
import { concat, recordAt } from '../src/core/ole/records.ts';
import { allShapes, readDefaults, readShapes } from '../src/core/ole/art/index.ts';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import { RECORD, Records } from '../src/sheets/xls/records.ts';
import { findDocuments } from '../tools/documents.ts';
const [found] = await findDocuments(process.argv[2]!), records = new Records(readStream(readCfb(new Uint8Array(readFileSync(found!.path))), 'Workbook')!);
let group: Uint8Array[] = [], pieces: Uint8Array[] = [];
while (records.move()) {
  const data = records.data.subarray(records.at, records.end);
  if (records.type === RECORD.MsoDrawingGroup) group.push(data);
  if (records.type === RECORD.MsoDrawing) pieces.push(data);
  if (records.type === RECORD.EOF && pieces.length) {
    for (const shape of allShapes(readShapes(concat(pieces)).shapes)) console.log(shape.id, shape.type, [...shape.flags].join(), JSON.stringify(shape.props).slice(0, 500));
    pieces = [];
  }
}
console.log('defaults', JSON.stringify(readDefaults(group.length ? recordAt(concat(group), 0) : undefined)));
