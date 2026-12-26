// Whether Excel files are as their specification demands (test/strict/xls.ts): `./dev node test/xls-strict.corpus.ts [part of a
// path] [--ours] [--format xlsx] [--every <n>] [--from <n>] [--seconds <n>] [--examples <n>] [--by <part of a program's name>]`.
// Without --ours it looks at the files of the corpus themselves, which tells whether the rules are those that Excel keeps to;
// with it, at what we write for them (--anew: without what we keep of the file as it was).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { isCfb, readCfb, readStream } from '../src/core/package/cfb.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { xls } from '../src/sheets/xls/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { strictXls } from './strict/xls.ts';

const { values: { ours, anew, format: wantedFormat = 'xls', every = '1', from = '0', seconds = '1100', examples = '3', by = '' }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { ours: { type: 'boolean' }, anew: { type: 'boolean' }, format: { type: 'string' }, every: { type: 'string' }, from: { type: 'string' }, seconds: { type: 'string' }, examples: { type: 'string' }, by: { type: 'string' } },
});
const documents = (await corpus()).filter(({ format, path, copies = [] }) => (format === wantedFormat || (wantedFormat === 'xls' && format === 'xlt')) && [path, ...copies].some((name) => name.includes(wanted)))
  .filter(({ sha256 }) => parseInt(sha256.slice(0, 8), 16) % Number(every) === Number(from) % Number(every)); // the same on every server

// The program that a file says it is from: the only string in its properties that begins so.
const program = (data: Uint8Array): string =>
  /(Microsoft (?:Office )?Excel|LibreOffice|OpenOffice|Aspose|WPS|Apache POI)[^\0]{0,40}/.exec(Buffer.from(readStream(readCfb(data), '\x05SummaryInformation') ?? []).toString('latin1'))?.[0] ?? 'unknown';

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
      const { source: _, ...workbook } = (await openDocument(data, path, password)).document as Workbook & { source?: unknown };
      data = await xls.write!((anew ? workbook : (await openDocument(data, path, password)).document) as Workbook);
    }
    if (!isCfb(data) || !readStream(readCfb(data), 'Workbook') || (!ours && !program(data).includes(by))) continue;
    counts.files++;
    const found = strictXls(data, ours ? undefined : password);
    counts[found.length ? 'bad' : 'good']++;
    for (const { rule, detail } of found) note(rule, `${path}${ours ? '' : ` (${program(data)})`}${detail === undefined ? '' : `: ${detail}`}`);
  } catch (error) {
    if (error instanceof DocumentError) { counts.refused++; continue; }
    counts.crashed++;
    note(String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim()).join(' ')), path);
  }
}
console.log(counts);
for (const [rule, { count, examples: found }] of [...problems].sort((a, b) => b[1].count - a[1].count)) console.log(`${count} × ${rule}\n    ${found.join('\n    ')}`);
