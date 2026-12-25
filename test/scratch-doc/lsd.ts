import { readFileSync } from 'node:fs';
import { open } from '../../src/word/doc/open.ts';
const { fib, streams } = open(readFileSync(process.argv[2]!), {}), [at] = fib.parts.get('styles')!, view = new DataView(streams.table.buffer, streams.table.byteOffset + at);
const size = view.getUint16(0, true), count = (size - 22) / 4, all = Array.from({ length: count }, (_, i) => view.getUint32(24 + i * 4, true) & 0xffff);
console.log(count, all.map((bits, i) => `${i}:${bits >> 4}${bits & 2 ? 'h' : ''}${bits & 4 ? 'u' : ''}${bits & 8 ? 'q' : ''}`).slice(255).join(' '));
