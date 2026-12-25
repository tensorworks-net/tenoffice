import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { open } from '../../src/word/doc/open.ts';
import { readStrings, readPlc } from '../../src/word/doc/plc.ts';
const names = process.argv.slice(2);
for (const { path } of await corpus()) {
  if (!names.some((name) => path.endsWith(`/${name}`))) continue;
  const { fib, streams } = open(readFileSync(join(LAB, 'corpus', path)), {}), part = (name: 'bookmarkNames' | 'bookmarkStarts' | 'bookmarkEnds' | 'footnoteMarks' | 'footnotes'): Uint8Array | undefined => { const [at, length] = fib.parts.get(name) ?? [0, 0]; return length ? streams.table.subarray(at, at + length) : undefined; };
  const texts = readStrings(part('bookmarkNames'), fib.isWord97 ? undefined : 1252, fib.isWord97).texts, starts = part('bookmarkStarts')?.length ?? 0, ends = part('bookmarkEnds')?.length ?? 0;
  console.log(path.split('/').at(-1), 'names', texts.length, texts.slice(0, 3), 'by ends', ends / 4 - 1, 'entry size', ends ? (starts - ends) / (ends / 4 - 1) : 'none', 'notes', JSON.stringify(readPlc(part('footnoteMarks'), 2)), JSON.stringify(readPlc(part('footnotes'), 0).positions), JSON.stringify(fib.lengths));
}
