// Whether PowerPoint files are as their specification demands (test/strict/ppt.ts): `./dev node test/ppt-strict.corpus.ts [part of a
// path] [--ours] [--format pptx] [--every <n>] [--from <n>] [--seconds <n>] [--examples <n>]`. Without --ours it looks at those files
// of the corpus that PowerPoint itself wrote, which tells whether the rules are those that it keeps to; with it, at what we write.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import type { Presentation } from '../src/slides/model.ts';
import { ppt } from '../src/slides/ppt/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { strictFile } from './strict/ppt.ts';

const { values: { ours, format: wantedFormat, every, from, seconds, examples }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: {
    ours: { type: 'boolean' }, format: { type: 'string', default: 'ppt' }, every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, seconds: { type: 'string', default: '1100' }, examples: { type: 'string', default: '3' },
  },
});
const OLD = new Set(['ppt', 'pps', 'pot']), DAMAGED = /fuzz|pass\/(hang|crash|ofz)|slideshow\/[0-9a-f]{20}/;
// A damaged input cannot establish which rules PowerPoint itself follows. If we can read it, our own output must still obey them.
const documents = (await corpus()).filter(({ format, path }) => (format === wantedFormat || (wantedFormat === 'ppt' && OLD.has(format))) && path.includes(wanted) && (ours || !DAMAGED.test(path)))
  .filter((_, index) => index % Number(every) === Number(from) % Number(every));
// Written by PowerPoint 97 or later, and not encrypted.
function isPowerPoints(data: Uint8Array): boolean {
  const file = readCfb(data), user = Buffer.from(readStream(file, 'Current User') ?? []);
  return user.length > 16 && user.readUInt32LE(12) === 0xe391c05f && /Microsoft (Office )?PowerPoint/.test(Buffer.from(readStream(file, '\x05SummaryInformation') ?? []).toString('latin1'));
}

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
    if (ours) {
      const { document } = await openDocument(data, path, password);
      if (!('slides' in document)) continue; // its name says that it is something else
      data = await ppt.write!(document as Presentation);
    } else if (password !== undefined || !isPowerPoints(data)) continue;
    const found = strictFile(data);
    counts.files++;
    counts[found.length ? 'bad' : 'good']++;
    for (const { rule, detail } of found) note(rule, `${path}${detail === undefined ? '' : `: ${detail}`}`);
  } catch (error) {
    if (error instanceof DocumentError) { counts.refused++; continue; }
    counts.crashed++;
    note(String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim()).join(' ')), path);
  }
}
console.log(counts);
for (const [rule, { count, examples: found }] of [...problems].sort((a, b) => b[1].count - a[1].count)) console.log(`${count} × ${rule}\n    ${found.join('\n    ')}`);
