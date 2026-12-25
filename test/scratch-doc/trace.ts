import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { read } from '../../src/word/doc/read.ts';
import { open } from '../../src/word/doc/open.ts';
import { readFonts } from '../../src/word/doc/fonts.ts';
const names = process.argv.slice(2);
for (const { path } of await corpus()) {
  if (!names.some((name) => path.endsWith(`/${name}`))) continue;
  const data = readFileSync(join(LAB, 'corpus', path));
  const { fib, streams } = open(data, {}), [at, length] = fib.parts.get('fonts') ?? [0, 0];
  console.log(path.split('/').at(-1), 'version', fib.version, 'language', fib.language.toString(16), 'wide', fib.isWide, 'fonts', JSON.stringify(readFonts(length ? streams.table.subarray(at, at + length) : undefined, fib.isWord97 ? undefined : 1252).map(({ name, charset }) => [name, charset])));
  try { read(data, {}); console.log('  read'); } catch (error) { console.log('  ', String((error as Error).stack).split('\n').slice(0, 7).map((line) => line.trim().replace(/file:.*repo\//, '')).join('\n     ')); }
}
