// Judges what we write by a program that is not ours: reads documents of the corpus with tenoffice, writes them in another format or
// their own, has LibreOffice draw that, and compares it with how it draws the original.
//
//   ./dev small node tools/compare/converted.ts doc:docx xls:xlsx --sample 60    what is before the colon written as what is after it
//   ./dev small node tools/compare/converted.ts docx:docx,doc,rtf --sample 60    each of these
//   ./dev node tools/compare/converted.ts doc:docx --only 0051-doc --page 2      one document, with a picture of a page to pull
//                                                                    (--height 1000), and with --keep the file that we wrote
//   … --libreoffice                                                              the same with LibreOffice's own conversions: where these
//                                                                    differ from the original as well it may be no fault of ours
//
// Runs of a sample are kept in ~/tenoffice/compare/converted/<from>-<to>/, with a contact sheet of the worst, and compared
// with the one before.
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { CorpusDocument } from '../corpus/index.ts';
import { APP_OF } from '../corpus/sniff.ts';
import { LAB } from '../corpus/source.ts';
import { corpus, findDocuments } from '../documents.ts';
import { convertAll as convertWithLibreOffice, renderAll } from '../reference/render.ts';
import { besides, compareConverted, type Conversion, type Converted } from './conversion.ts';
import type { Result } from './measure.ts';
import { runTasks } from './pool.ts';
import { ranInQueue } from './queue.ts';
import { withReferences } from './reference.ts';
import { contactSheet, details, keep, measureNow, previous, summary, worstPage } from './report.ts';
import { sample } from './sample.ts';
import { quantile } from './words.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sample: { type: 'string', default: '60' },
    only: { type: 'string', multiple: true },
    page: { type: 'string' },
    height: { type: 'string', default: '500' },
    sheet: { type: 'string', default: '16' },
    pictures: { type: 'string', default: '3' },
    keep: { type: 'boolean' },
    libreoffice: { type: 'boolean' },
  },
});
const pairs = positionals.flatMap((pair) => { const [from = '', to = from] = pair.split(':'); return to.split(',').map((format) => ({ from, to: format })); });
if (!pairs.length || pairs.some(({ from, to }) => !APP_OF.has(from) || APP_OF.get(from) !== APP_OF.get(to))) throw new Error('Say which: doc:docx, or docx:docx,doc,rtf');

const JOBS = 2, TIMEOUT = 60_000, FEW = 2;

// Writes them to `files` and says how it went.
async function convertAll(documents: readonly CorpusDocument[], to: string, files: string): Promise<ReadonlyMap<string, Conversion>> {
  await mkdir(files, { recursive: true });
  if (values.libreoffice) {
    const written = await convertWithLibreOffice([...documents], to, files, { corpus: join(LAB, 'corpus'), output: files, temporary: join(LAB, 'tmp'), jobs: JOBS });
    return new Map(documents.map(({ sha256 }) => [sha256, written.has(sha256) ? { status: 'ok' } : { status: 'crashed', error: 'LibreOffice does not write it' }]));
  }
  const made = new Map<string, Conversion>();
  await runTasks(documents.map(({ sha256, path, password }) => ({ type: 'convert', file: { sha256, password, path: join(LAB, 'corpus', path) }, to, output: join(files, `${sha256}.${to}`) })), { jobs: JOBS, timeout: TIMEOUT }, (task, answer) => {
    if (task.type === 'convert') made.set(task.file.sha256, typeof answer === 'string' ? { status: 'crashed', error: answer } : answer as Conversion);
  });
  return made;
}

async function measureAll(documents: readonly CorpusDocument[], to: string, work: string): Promise<{ readonly results: Result[]; readonly converted: ReadonlyMap<string, Converted> }> {
  const files = join(work, 'files'), among = join(work, to), made = await convertAll(documents, to, files);
  const written = documents.filter(({ sha256 }) => made.get(sha256)?.status === 'ok');
  await renderAll(written.map((document) => ({ ...document, path: `${document.sha256}.${to}`, format: to, flags: [] })), { corpus: files, output: among, temporary: join(LAB, 'tmp'), jobs: JOBS, values: false, log: () => {} });
  const converted = new Map(documents.map(({ sha256, path, format }) => [sha256, { sha256, path, format, to, among }])), results: Result[] = [];
  for (const [sha256, about] of converted) {
    const conversion = made.get(sha256)!, { path, format } = about;
    results.push(conversion.status === 'ok' ? await compareConverted(about, conversion, Number(values.pictures)) : { sha256, path, format, status: conversion.status, error: conversion.error, score: 0 });
  }
  return { results: results.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path)), converted };
}

async function some(documents: readonly CorpusDocument[], to: string, work: string): Promise<void> {
  const { results, converted } = await measureAll(documents, to, work), directory = join(LAB, 'tmp/compare');
  await mkdir(directory, { recursive: true });
  for (const result of results) {
    const page = values.page === undefined ? worstPage(result) : Number(values.page) - 1, about = converted.get(result.sha256)!, picture = await besides(about, page, Number(values.height)), name = join(directory, `${basename(result.path)}-as-${to}${values.libreoffice ? '-by-libreoffice' : ''}`);
    console.log(details(result));
    if (picture) await writeFile(`${name}-${page + 1}.png`, picture);
    if (picture) console.log(`${name}-${page + 1}.png`);
    if (values.keep) await rename(join(work, 'files', `${result.sha256}.${to}`), `${name}.${to}`);
  }
}

async function many(documents: readonly CorpusDocument[], from: string, to: string, work: string): Promise<string> {
  const { results, converted } = await measureAll(documents, to, work), directory = join(LAB, 'compare/converted', `${from}-${to}${values.libreoffice ? '-by-libreoffice' : ''}`), date = new Date().toISOString().slice(0, 19).replaceAll(':', '');
  const before = await previous(directory, results), measure = await measureNow(), pictures = join(directory, date);
  await keep(directory, date, results, measure);
  console.log(`\n== ${from} as ${to}\n${summary(results, before, measure)}`);
  const worst = results.filter(({ status }) => status === 'ok').slice(0, Number(values.sheet));
  await mkdir(pictures);
  for (const result of worst) await writeFile(join(pictures, `${result.sha256}.png`), (await besides(converted.get(result.sha256)!, worstPage(result), Number(values.height)))!);
  console.log(`\nThe worst ${worst.length}: ${await contactSheet(pictures, worst)}`);
  const scores = results.filter(({ status }) => status === 'ok' || status === 'crashed').map(({ score }) => score), above = scores.filter((score) => score > 90).length;
  return `${from.padEnd(5)} as ${to.padEnd(5)} ${String(scores.length).padStart(4)}   median ${(quantile(scores, 0.5) ?? 0).toFixed(1).padStart(5)}   above 90 ${String(Math.round(above / (scores.length || 1) * 100)).padStart(3)} %`;
}

async function main(): Promise<void> {
  const wanted = values.only && new Set((await Promise.all(values.only.map(findDocuments))).flat().map(({ sha256 }) => sha256));
  const chosen = (wanted?.size ?? Infinity) <= FEW;
  if (!chosen && await ranInQueue()) return;
  const table: string[] = [];
  for (const { from, to } of pairs) {
    const documents = await withReferences(wanted ? (await corpus()).filter(({ sha256, format }) => format === from && wanted.has(sha256)) : await sample(APP_OF.get(from)!, Number(values.sample), [from]));
    const work = await mkdtemp(join(LAB, 'tmp/converted-'));
    try {
      if (wanted) await some(documents, to, work);
      else table.push(await many(documents, from, to, work));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  if (table.length) console.log(`\n${table.join('\n')}`);
}

await main();
