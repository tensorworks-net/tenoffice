import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
for (const [path, at] of [['poi/test-data/document/word2.doc', 0x1833], ['libreoffice/sw/qa/core/data/ww5/pass/hang-3.doc', 0x12]] as const) console.log(readFileSync(join(LAB, 'corpus', path)).subarray(at, at + 60).toString('hex'));
