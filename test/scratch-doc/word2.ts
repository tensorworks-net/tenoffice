import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
import { open } from '../../src/word/doc/open.ts';
const [wanted = '', most = '3'] = process.argv.slice(2);
const hex = (data: Uint8Array): string => Buffer.from(data).toString('hex').replace(/(..)/g, '$1 ');
for (const path of [wanted]) {
  const data = readFileSync(join(LAB, 'corpus', path));
  if (data[0] !== 0xdb || data[1] !== 0xa5) continue;
  console.log('==', path, data.length);
  if (!wanted || !path.includes(wanted)) continue;
  const { fib, streams } = open(data, {});
  console.log(JSON.stringify(fib.lengths), JSON.stringify([...fib.parts]));
  for (const name of ['characters', 'paragraphs', 'styles', 'sections', 'fonts'] as const) {
    const [at, length] = fib.parts.get(name) ?? [0, 0], plc = streams.table.subarray(at, at + length);
    console.log(name, length, hex(plc.subarray(0, 200)));
    if (name !== 'characters' && name !== 'paragraphs') continue;
    const count = (length - 4) / 6, view = new DataView(plc.buffer, plc.byteOffset, plc.length);
    for (let i = 0; i < Math.min(count, Number(most)); i++) {
      const page = view.getUint16((count + 1) * 4 + i * 2, true), own = data.subarray(page * 512, page * 512 + 512);
      console.log(`  page ${page}, ${own[511]} entries\n   ${hex(own)}`);
    }
  }
}
