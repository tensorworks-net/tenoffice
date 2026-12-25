// Whether Word files are as their specification demands (test/strict/doc.ts): `./dev node test/doc-strict.corpus.ts [part of a
// path] [--ours] [--format docx] [--every <n>] [--from <n>] [--seconds <n>] [--examples <n>] [--by <part of a program's name>]`.
// Without --ours it looks at the files of the corpus themselves, which tells whether the rules are those that Word keeps to;
// with it, at what we write for them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { findStorage, readStream, type CfbStorage } from '../src/core/package/cfb.ts';
import { open } from '../src/word/doc/open.ts';
import { doc } from '../src/word/doc/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { strictDoc } from './strict/doc.ts';

const { values: { ours, format: wantedFormat = 'doc', every = '1', from = '0', seconds = '1100', examples = '3', by = '' }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { ours: { type: 'boolean' }, format: { type: 'string' }, every: { type: 'string' }, from: { type: 'string' }, seconds: { type: 'string' }, examples: { type: 'string' }, by: { type: 'string' } },
});
const documents = (await corpus()).filter(({ format, path, copies = [] }) => (format === wantedFormat || (wantedFormat === 'doc' && format === 'dot')) && [path, ...copies].some((name) => name.includes(wanted)))
  .filter((_, index) => index % Number(every) === Number(from) % Number(every));

// The program that a file says it is from: the only string in its properties that begins so.
const program = (file: CfbStorage | undefined): string =>
  /(Microsoft (?:Office )?Word|Microsoft Word|LibreOffice|OpenOffice|Aspose|WPS)[^\0]{0,40}/.exec(Buffer.from((file && readStream(file, '\x05SummaryInformation')) ?? []).toString('latin1'))?.[0] ?? 'unknown';

const counts = { files: 0, good: 0, bad: 0, refused: 0, crashed: 0 }, problems = new Map<string, { count: number; readonly examples: string[] }>(), start = Date.now();
const note = (rule: string, example: string): void => {
  const known = problems.get(rule) ?? { count: 0, examples: [] };
  known.count++;
  if (known.examples.length < Number(examples)) known.examples.push(example);
  problems.set(rule, known);
};
for (const { path, password } of documents) {
  if (Date.now() - start > Number(seconds) * 1000) break;
  try {
    let data: Uint8Array = readFileSync(join(LAB, 'corpus', path));
    if (ours) data = await doc.write!((await openDocument(data, path, password)).document as WordDocument);
    const { file, fib, streams } = open(data, password === undefined || ours ? {} : { password });
    if (!fib.isWord97 || (!ours && !program(file).includes(by))) continue;
    counts.files++;
    const pool = file && findStorage(file, 'ObjectPool'), found = strictDoc({ ...streams, ...(pool && { objects: new Set(pool.entries.keys()) }) });
    counts[found.length ? 'bad' : 'good']++;
    for (const { rule, detail } of found) note(rule, `${path}${ours ? '' : ` (${program(file)})`}${detail === undefined ? '' : `: ${detail}`}`);
  } catch (error) {
    if (error instanceof DocumentError) { counts.refused++; continue; }
    counts.crashed++;
    note(String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim()).join(' ')), path);
  }
}
console.log(counts);
for (const [rule, { count, examples: found }] of [...problems].sort((a, b) => b[1].count - a[1].count)) console.log(`${count} × ${rule}\n    ${found.join('\n    ')}`);
