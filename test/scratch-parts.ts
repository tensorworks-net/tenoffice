// Scratch: writes a corpus file anew into the scratch directory, for comparing. Not to be kept.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, write } from '../src/word/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const { path } = (await corpus()).find(({ path }) => path.endsWith(process.argv[2]!))!;
const data = readFileSync(join(LAB, 'corpus', path));
writeFileSync(join(LAB, 'tmp/docx/a.docx'), data);
writeFileSync(join(LAB, 'tmp/docx/b.docx'), await write(await read(data), 'docx'));
console.log(path);
