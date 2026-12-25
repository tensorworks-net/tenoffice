import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
import { read } from '../../src/word/doc/read.ts';
import { outline } from '../word-outline.ts';
const [path = '', lines = '60'] = process.argv.slice(2), file = existsSync(path) ? path : join(LAB, 'corpus', path);
const doc = read(readFileSync(file), { onWarning: (w) => console.log('!', w.message) });
console.log(JSON.stringify(doc.section), JSON.stringify(doc.styles), JSON.stringify(doc.fonts));
console.log(outline(doc).split('\n').slice(0, Number(lines)).join('\n'));
