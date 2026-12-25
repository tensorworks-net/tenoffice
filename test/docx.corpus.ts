// Reads every WordprocessingML file in the corpus, writes it and reads it again: `./dev node test/docx.corpus.ts [part of a
// path] [--out <dir>] [--part 0/5] [--from <format>]`. Says how many came back the same and shows the first difference of
// each of the others. `--part 0/5` takes every fifth, 1/5 those after them. With --out the written files are kept, for
// test/docx.validate.py and LibreOffice to look at. With --from doc, rtf, odt… files of that format are read and written
// as docx, which shows what a docx cannot hold of them.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { equal } from '../src/core/equal.ts';
import type { ReadOptions } from '../src/core/document/document.ts';
import { read } from '../src/word/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import * as formats from '../src/word/docx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { out, part = '0/1', from }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, part: { type: 'string' }, from: { type: 'string' } } });
const [own, parts] = part.split('/').map(Number);
const documents = (await corpus()).filter(({ format, path, copies = [] }) => (from ? format === from : format in formats) && [path, ...copies].some((name) => name.includes(wanted)))
  .filter((_, index) => index % parts! === own);
if (out) mkdirSync(out, { recursive: true });

const counts = { files: 0, same: 0, different: 0, refused: 0, crashed: 0, slow: 0, warnings: 0 };
const differences: string[] = [];
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

process.on('SIGTERM', () => { report(); process.exit(1); }); // from `timeout`: what there is so far

// Parts may go to other names, and those that were kept may lead to others. In kept XML namespaces may be declared
// elsewhere, and VML has names for its shapes where others have numbers.
const comparable = ({ media, kept: _, ...document }: WordDocument): unknown => plain({
  ...document, media: Object.fromEntries(Object.entries(media).map(([id, { name: _name, relationships: _relationships, ...medium }]) => [id, medium])),
});
function plain(value: unknown): unknown {
  if (typeof value === 'string') return value.includes('xmlns') ? value.replace(/ xmlns(:\w+)?="[^"]*"/g, '') : value;
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map(plain);
  const { vml, drawing, ...rest } = value as Record<string, unknown>;
  const own = Object.fromEntries(Object.entries(rest).map(([key, inner]) => [key, plain(inner)]));
  return drawing === undefined ? own : { ...own, vml: !!vml, drawing: vml ? plain(JSON.parse(JSON.stringify(drawing, (key, inner: unknown) => (key === 'id' ? undefined : inner)))) : plain(drawing) };
}

for (const { path, format, sha256 } of documents) {
  counts.files++;
  const file = from ? { ...formats.docx, read: (data: Uint8Array, options: ReadOptions) => read(data, { ...options, name: path }) } : formats[format as keyof typeof formats];
  const start = performance.now();
  try {
    const first = await file.read!(readFileSync(join(LAB, 'corpus', path)), {
      onWarning: ({ message, where }) => { counts.warnings++; note(`warning: ${message.replace(/\d+/g, '#')}`, `${path} ${where ?? ''}`); },
    });
    const written = await file.write!(first);
    if (out) writeFileSync(join(out, `${sha256.slice(0, 8)}-${basename(path)}${from ? '.docx' : ''}`), written);
    const second = await (from ? formats.docx : file).read!(written, { onWarning: ({ message, where }) => note(`written: ${message.replace(/\d+/g, '#')}`, `${path} ${where ?? ''}`) });
    const [before, after] = [comparable(first), comparable(second)];
    if (equal(before, after)) counts.same++;
    else {
      counts.different++;
      differences.push(`${difference(before, after)}\n    ${path}`);
    }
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
  if (time > 2000) { counts.slow++; note('slow', `${path} ${Math.round(time)} ms`); }
}

report();

function report(): void {
  console.log(counts);
  for (const difference of differences) console.log(`differs at ${difference}`);
  for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60)) console.log(`${count} × ${problem}\n    ${example}`);
}

function difference(a: unknown, b: unknown, path = ''): string {
  if (typeof a === 'string' && typeof b === 'string') { // from a little before they part
    const [left, right] = [a, b], near = Math.max(0, [...left].findIndex((letter, i) => letter !== right[i]) - 40);
    [a, b] = [left.slice(near), right.slice(near)];
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path.replace(/\/\d+/g, '/*')}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = (a as Record<string, unknown>)[key], right = (b as Record<string, unknown>)[key];
    if (!equal(left, right)) return difference(left, right, `${path}/${key}`);
  }
  return path;
}
