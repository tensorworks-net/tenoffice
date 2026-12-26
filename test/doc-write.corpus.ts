// Reads documents, writes them as .doc and reads that again: `./dev node test/doc-write.corpus.ts [part of a path]
// [--format docx] [--out <dir>] [--every <n>] [--examples <n>] [--show]`. Says how many came back the same and where the others first differ.
// With --out the written files are kept, for LibreOffice to look at.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { doc } from '../src/word/doc/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { outline } from './word-outline.ts';

const { values: { out, every = '1', format: wantedFormat = 'doc', examples = '4', show }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { out: { type: 'string' }, every: { type: 'string' }, format: { type: 'string' }, examples: { type: 'string' }, show: { type: 'boolean' } },
});
const documents = (await corpus()).filter(({ format, path, copies = [] }) => (format === wantedFormat || (wantedFormat === 'doc' && format === 'dot')) && [path, ...copies].some((name) => name.includes(wanted)))
  .filter((_, index) => index % Number(every) === 0);
if (out) mkdirSync(out, { recursive: true });

const counts = { files: 0, same: 0, sameText: 0, different: 0, refused: 0, crashed: 0 };
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) { known.count++; if (known.count <= Number(examples)) known.example += `\n    ${example}`; }
  else problems.set(problem, { count: 1, example });
};
// The first lines that differ.
const difference = (a: string, b: string): string => {
  const left = a.split('\n'), right = b.split('\n'), at = left.findIndex((line, i) => line !== right[i]);
  const from = [...(left[at] ?? '')].findIndex((character, i) => character !== (right[at] ?? '')[i]), begin = Math.max(0, from - 40);
  return `${(left[at] ?? '').slice(begin, begin + 130)}\n      → ${(right[at] ?? '').slice(begin, begin + 130)}`;
};

// Lengths are in twips or parts of a percent in the file, so that a size may come back a little over or below the half point.
const withSizesOf = (text: string, first: string): string => {
  const sizes = [...first.matchAll(/ (\d+)x(\d+)/g)];
  let i = 0;
  return text.replace(/ (\d+)x(\d+)/g, (size, width: string, height: string) => {
    const before = sizes[i++];
    return before && Math.abs(Number(width) - Number(before[1])) <= 1 && Math.abs(Number(height) - Number(before[2])) <= 1 ? before[0] : size;
  });
};
const numbered = (text: string): string => text.replace(/image\d+/g, 'image').replace(/"z":\d+/g, '"z":');
// Every file has the default styles and a list of Word's own, whether the document says something about them or not.
const withoutNew = (after: string, before: string): string => {
  const had = new Set(before.split('\n').flatMap((line) => /^-- style \S+/.exec(line)?.[0] ?? []));
  return (before.includes('"latentStyles"') ? after : after.replace(/,"latentStyles":"(?:[^"\\]|\\.)*"/, '')).split('\n').filter((line) => { const style = /^-- style \S+/.exec(line)?.[0]; return !style || had.has(style) || !line.includes('"default":true'); }).join('\n');
};

for (const { path, sha256, password } of documents) {
  counts.files++;
  try {
    const first = (await openDocument(readFileSync(join(LAB, 'corpus', path)), path, password)).document as WordDocument;
    const written = await doc.write!(first);
    if (out) writeFileSync(join(out, `${sha256.slice(0, 12)}.doc`), written);
    const second = await doc.read!(written, { onWarning: ({ message }) => note(`written: ${message.replace(/\d+/g, '#')}`, path) });
    const before = numbered(outline(first)), after = withSizesOf(withoutNew(numbered(outline(second)), before), before);
    const [was, now] = [first, second].map((document) => outline(document, { props: false, newer: wantedFormat === 'doc' })) as [string, string], words = [was, withSizesOf(now, was)] as const, sameText = words[0] === words[1];
    if (show) console.log(`==== ${path}\n---- before\n${before}\n---- after\n${after}`);
    if (sameText) counts.sameText++;
    if (before === after) counts.same++;
    else {
      counts.different++;
      if (sameText) note(`differs: ${difference(before, after).replace(/\d+(\.\d+)?/g, '#').slice(0, 90)}`, `${path}\n      ${difference(before, after)}`);
      else note('differs in the text', `${path}\n      ${difference(...words)}`);
    }
  } catch (error) {
    if (error instanceof DocumentError) counts.refused++;
    else {
      counts.crashed++;
      note(String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim().replace(/file:.*repo\//, '')).join(' ')), path);
    }
  }
}
console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 40)) console.log(`${count} × ${problem}\n    ${example}`);
