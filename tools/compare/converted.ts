// Judges what we write by a program that is not ours: reads documents of the corpus with tenoffice, writes them in another format or
// their own, has LibreOffice draw that, and compares it with how it draws the original.
//
//   ./dev small node tools/compare/converted.ts doc:docx xls:xlsx --sample 60    what is before the colon written as what is after it
//   ./dev small node tools/compare/converted.ts docx:docx,doc,rtf --sample 60    each of these
//   ./dev small node tools/compare/converted.ts ppt:pptx --pairs                 those that the corpus has in both formats
//   ./dev node tools/compare/converted.ts doc:docx --only 0051-doc --page 2      one document, with a picture of a page to pull
//                                                                    (--height 1000), and with --keep the file that we wrote
//
// Beside those that come out worst it puts what LibreOffice's own conversion makes of them: where that differs from the original
// as well it may be no fault of ours. With --pairs it is the file of the same name in the other format, which as a rule somebody
// saved in Office: where that comes out better, ours is not what Office writes. Runs of a sample are kept in
// ~/tenoffice/compare/converted/<from>-<to>/, with a contact sheet of the worst, and compared with the one before.
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { CorpusDocument } from '../corpus/index.ts';
import { APP_OF } from '../corpus/sniff.ts';
import { LAB } from '../corpus/source.ts';
import { corpus, findDocuments } from '../documents.ts';
import { convertAll, renderAll } from '../reference/render.ts';
import { besides, type Conversion, type Converted } from './conversion.ts';
import { type Result, verdictOf } from './measure.ts';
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
    pairs: { type: 'boolean' },
  },
});
const pairs = positionals.flatMap((pair) => { const [from = '', to = from] = pair.split(':'); return to.split(',').map((format) => ({ from, to: format })); });
if (!pairs.length || pairs.some(({ from, to }) => !APP_OF.has(from) || APP_OF.get(from) !== APP_OF.get(to))) throw new Error('Say which: doc:docx, or docx:docx,doc,rtf');

const JOBS = 2, TIMEOUT = 60_000, FEW = 2;

// Each of these puts the documents in the other format into `files` and says how it went.
type Convert = (documents: readonly CorpusDocument[], to: string, files: string) => Promise<ReadonlyMap<string, Conversion>>;

const byLibreOffice: Convert = async (documents, to, files) => {
  const written = await convertAll([...documents], to, files, { corpus: join(LAB, 'corpus'), output: files, temporary: join(LAB, 'tmp'), jobs: JOBS });
  return new Map(documents.map(({ sha256 }) => [sha256, written.has(sha256) ? { status: 'ok' } : { status: 'crashed', error: 'LibreOffice does not write it' }]));
};

const byUs: Convert = async (documents, to, files) => {
  const made = new Map<string, Conversion>();
  await runTasks(documents.map(({ sha256, path, format, password }) => ({ type: 'convert', file: { sha256, password, path: join(LAB, 'corpus', path) }, format, to, output: join(files, `${sha256}.${to}`) })), { jobs: JOBS, timeout: TIMEOUT }, (task, answer) => {
    if (task.type === 'convert') made.set(task.file.sha256, typeof answer === 'string' ? { status: 'crashed', error: answer } : answer as Conversion);
  });
  return made;
};

const stemOf = (path: string): string => path.replace(/\.[^./]*$/, '');
const twins = async (to: string): Promise<ReadonlyMap<string, string>> => new Map((await corpus()).filter(({ format, flags }) => format === to && !flags.includes('encrypted')).map(({ path }) => [stemOf(path), path]));

const byItsTwin: Convert = async (documents, to, files) => {
  const paths = await twins(to), made = new Map<string, Conversion>();
  for (const { sha256, path } of documents) {
    const twin = paths.get(stemOf(path));
    if (twin) await copyFile(join(LAB, 'corpus', twin), join(files, `${sha256}.${to}`)).then(() => made.set(sha256, { status: 'ok' }), () => {});
    if (!made.has(sha256)) made.set(sha256, { status: 'missing' });
  }
  return made;
};

const byAnother = values.pairs ? byItsTwin : byLibreOffice, WHOSE = values.pairs ? 'the file beside it' : "LibreOffice's own conversion";

interface Measured {
  readonly results: Result[];              // from the worst to the best
  readonly converted: ReadonlyMap<string, Converted>;
}

async function measureAll(convert: Convert, documents: readonly CorpusDocument[], to: string, work: string): Promise<Measured> {
  const files = join(work, 'files'), among = join(work, 'drawn');
  await mkdir(files, { recursive: true });
  const made = await convert(documents, to, files);
  const written = documents.filter(({ sha256 }) => made.get(sha256)?.status === 'ok');
  await renderAll(written.map((document) => ({ ...document, path: `${document.sha256}.${to}`, format: to, flags: [] })), { corpus: files, output: among, temporary: join(LAB, 'tmp'), jobs: JOBS, values: false, log: () => {} });
  const converted = new Map(documents.map(({ sha256, path, format }) => [sha256, { sha256, path, format, to, among }])), results: Result[] = [];
  const failed = ({ sha256, path, format }: Converted, status: Result['status'], error?: string): void => { results.push({ sha256, path, format, status, error, score: 0 }); };
  for (const [sha256, about] of converted) if (made.get(sha256)!.status !== 'ok') failed(about, made.get(sha256)!.status, made.get(sha256)!.error);
  await runTasks(written.map(({ sha256 }) => ({ type: 'judge', about: converted.get(sha256)!, conversion: made.get(sha256)!, pictures: Number(values.pictures) })), { jobs: JOBS, timeout: 2 * TIMEOUT }, (task, answer) => {
    if (task.type !== 'judge') return;
    if (typeof answer === 'string') failed(task.about, 'crashed', `comparing: ${answer}`);
    else results.push(answer as Result);
  });
  return { results: results.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path)), converted };
}

async function some(documents: readonly CorpusDocument[], to: string, work: string): Promise<void> {
  const ours = await measureAll(byUs, documents, to, join(work, 'ours')), control = await measureAll(byAnother, documents, to, join(work, 'control')), directory = join(LAB, 'tmp/compare');
  await mkdir(directory, { recursive: true });
  for (const result of ours.results) {
    const page = values.page === undefined ? worstPage(result) : Number(values.page) - 1, name = join(directory, `${basename(result.path)}-as-${to}`);
    const picture = await besides(ours.converted.get(result.sha256)!, page, Number(values.height), control.converted.get(result.sha256), WHOSE);
    console.log(`${details(result)}\n  ${WHOSE} has ${scoreIn(control, result)}`);
    if (picture) await writeFile(`${name}-${page + 1}.png`, picture);
    if (picture) console.log(`${name}-${page + 1}.png`);
    if (values.keep && result.status === 'ok') await rename(join(work, 'ours/files', `${result.sha256}.${to}`), `${name}.${to}`);
  }
}

const scoreIn = ({ results }: Measured, { sha256 }: Result): string => { const found = results.find((result) => result.sha256 === sha256); return found?.status === 'ok' ? found.score.toFixed(1) : '–'; };

async function many(documents: readonly CorpusDocument[], from: string, to: string, work: string): Promise<string> {
  const { results, converted } = await measureAll(byUs, documents, to, join(work, 'ours')), directory = join(LAB, 'compare/converted', `${from}-${to}${values.pairs ? '-pairs' : ''}`), date = new Date().toISOString().slice(0, 19).replaceAll(':', '');
  const before = await previous(directory, results), measure = await measureNow(), pictures = join(directory, date);
  await keep(directory, date, results, measure);
  console.log(`\n== ${from} as ${to}\n${summary(results, before, measure)}`);
  const worst = results.filter((result) => result.status === 'ok' && verdictOf(result) !== 'same').slice(0, Number(values.sheet)), few = new Set(worst.map(({ sha256 }) => sha256));
  const control = await measureAll(byAnother, documents.filter(({ sha256 }) => few.has(sha256)), to, join(work, 'control'));
  await mkdir(pictures);
  for (const result of worst) await writeFile(join(pictures, `${result.sha256}.png`), (await besides(converted.get(result.sha256)!, worstPage(result), Number(values.height), control.converted.get(result.sha256), WHOSE))!);
  console.log(`\nThe worst, and what ${WHOSE} has: ${await contactSheet(pictures, worst)}`);
  for (const result of worst) console.log(`  ${result.score.toFixed(1).padStart(5)} ${scoreIn(control, result).padStart(5)}  ${result.sha256.slice(0, 12)}  ${basename(result.path)}   ${(result.warnings ?? []).join('; ').slice(0, 200)}`);
  const scores = results.filter(({ status }) => status === 'ok' || status === 'crashed').map(({ score }) => score), above = scores.filter((score) => score > 90).length;
  return `${from.padEnd(5)} as ${to.padEnd(5)} ${String(scores.length).padStart(4)}   median ${(quantile(scores, 0.5) ?? 0).toFixed(1).padStart(5)}   above 90 ${String(Math.round(above / (scores.length || 1) * 100)).padStart(3)} %`;
}

async function main(): Promise<void> {
  const wanted = values.only && new Set((await Promise.all(values.only.map(findDocuments))).flat().map(({ sha256 }) => sha256));
  const chosen = (wanted?.size ?? Infinity) <= FEW;
  if (!chosen && await ranInQueue()) return;
  const table: string[] = [];
  for (const { from, to } of pairs) {
    const most = Number(values.sample), paired = values.pairs && await twins(to);
    const known = wanted || paired ? (await corpus()).filter(({ format, sha256, path }) => format === from && (!wanted || wanted.has(sha256)) && (!paired || paired.has(stemOf(path)))) : await sample(APP_OF.get(from)!, most, [from]);
    const documents = await withReferences(known.filter((_, i) => i % Math.ceil(known.length / most) === 0));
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
