// Reads every binary Word document in the corpus: `./dev node test/doc.corpus.ts [part of a path] [--show]`. Says how many
// could be read, what was warned about, and what was slow. With --show, prints what was read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { doc } from '../src/word/doc/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { outline } from './word-outline.ts';

const { values: { show, every = '1' }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { show: { type: 'boolean' }, every: { type: 'string' } } });
const documents = (await corpus()).filter(({ format, path, copies = [] }) => (format === 'doc' || format === 'dot') && [path, ...copies].some((name) => name.includes(wanted)))
  .filter((_, index) => index % Number(every) === 0);

const counts = { files: 0, read: 0, empty: 0, refused: 0, crashed: 0, slow: 0 };
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) { known.count++; if (known.count <= 40) known.example += `\n    ${example}`; }
  else problems.set(problem, { count: 1, example });
};

for (const { path, password } of documents) {
  counts.files++;
  const start = performance.now();
  try {
    const document = await doc.read!(readFileSync(join(LAB, 'corpus', path)), {
      ...(password !== undefined && { password }), onWarning: ({ message }) => note(`warning: ${message.replace(/\d+/g, '#')}`, path),
    });
    counts.read++;
    if (show) console.log(`==== ${path}\n${outline(document)}`);
    if (!/[\p{L}\p{N}]|<drawing/u.test(outline(document, { props: false }).replace(/^\s*(-- .*|<\/?(table|row|cell)>)$/gm, ''))) { counts.empty++; note('nothing in it', path); }
  } catch (error) {
    if (error instanceof DocumentError) {
      counts.refused++;
      note(`refused: ${error.message}`, path);
    } else {
      counts.crashed++;
      note(String((error as Error).stack?.split('\n').slice(0, 4).join(' ')), path);
    }
  }
  const time = performance.now() - start;
  if (time > 1000) { counts.slow++; note(`slow: ${path}`, `${Math.round(time)} ms`); }
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 80)) console.log(`${count} × ${problem}\n    ${example}`);
