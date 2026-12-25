// How long one OpenDocument file takes to read and to write.  node test/odf.speed.ts <file>
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { Format, OfficeDocument } from '../src/core/document/document.ts';

const [path = ''] = process.argv.slice(2), format = extname(path).slice(1), directory = /^f?od[tm]$|ott/.test(format) ? 'word/odt' : /s$/.test(format) ? 'sheets/ods' : 'slides/odp';
const own = ((await import(`../src/${directory}/index.ts`)) as Record<string, Format<OfficeDocument>>)[format]!, data = new Uint8Array(readFileSync(path));
let from = performance.now();
const passed = (what: string): void => {
  const now = performance.now();
  console.log(`${what}: ${(now - from).toFixed(0)} ms, ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);
  from = now;
};
const document = await own.read!(data);
passed('read');
await own.write!(document);
passed('write');
