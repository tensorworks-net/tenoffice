import { readFileSync } from 'node:fs';
import { open } from '../../src/word/doc/open.ts';
const { fib, streams } = open(readFileSync(process.argv[2]!), {});
for (const name of ['tagNames', 'tagStarts', 'tagEnds', 'tagData', 'controlNames', 'controlStarts', 'controlEnds'] as const) {
  const [at, length] = fib.parts.get(name) ?? [0, 0];
  if (length) console.log(name, length, Buffer.from(streams.table.subarray(at, at + Math.min(length, 420))).toString('latin1').replace(/[^\x20-\x7e]/g, (c) => `<${c.charCodeAt(0).toString(16)}>`));
}
