import { readFileSync } from 'node:fs';
import { xls } from '../src/sheets/xls/index.ts';
import { findDocuments } from '../tools/documents.ts';
const [wanted = '', ...path] = process.argv.slice(2), [found] = await findDocuments(wanted);
const book = await xls.read!(new Uint8Array(readFileSync(found!.path)), { onWarning: (w) => console.log(w) });
let value: any = book;
for (const step of path) value = value?.[step];
console.log(JSON.stringify(value)?.slice(0, 4000));
