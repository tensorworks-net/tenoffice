// Renders documents of the corpus with tenoffice and measures how far that is from LibreOffice's rendering.
//
//   ./dev node tools/compare/run.ts word                      the same 100 each time, of all formats and sources
//   ./dev node tools/compare/run.ts word --sample 500 --format docx
//   ./dev node tools/compare/run.ts slides --all              all that have been rendered by LibreOffice so far
//   ./dev node tools/compare/run.ts word --only tdf12345      those whose path has this in it, or whose hash begins so
//   ./dev node tools/compare/run.ts --written arabic --written vertical --sample 40    those that tools/corpus/scripts.ts lists,
//                                                             each kind by itself; for all applications or the one that is named
//   ./dev node tools/compare/run.ts --word                    against Word instead, with some 230 documents that there are PDFs of by
//                                                             Word; also with --only and --show (tools/reference/word.ts fetches them)
//   ./dev node tools/compare/run.ts --show tdf12345 --page 2  one page: reference, ours and both, in one PNG to pull (--height 1000)
//
// More than a few documents wait for one of the places for long jobs on the server by themselves. What LibreOffice has not
// rendered yet of a sample is rendered first. Runs of a sample are kept in ~/tenoffice/compare/<app>/, with a contact
// sheet of the worst, and compared with the one before. Documents that say the time or something at random have no part in the
// score (moment.ts).
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { writtenIn } from '../corpus/scripts.ts';
import { type App, APPS, corpus, findDocuments } from '../documents.ts';
import { renderAll } from '../reference/render.ts';
import type { Result } from './measure.ts';
import { type PoolOptions, runTasks } from './pool.ts';
import { ranInQueue } from './queue.ts';
import { againstWord, hasReference } from './reference.ts';
import { contactSheet, details, keep, measureNow, previous, summary, worstPage } from './report.ts';
import { sample, varied } from './sample.ts';

interface RunOptions extends PoolOptions {
  readonly pictures: number;               // of how many pages the looks are compared
  readonly progress?: (done: number, of: number) => void;
}

const fileOf = ({ sha256, path, password }: CorpusDocument) => ({ sha256, password, path: join(LAB, 'corpus', path) });

async function measureAll(documents: readonly CorpusDocument[], { pictures, progress, ...options }: RunOptions): Promise<Result[]> {
  const results: Result[] = [];
  await runTasks(documents.map((document) => ({ type: 'measure', file: fileOf(document), path: document.path, format: document.format, pictures })), options, (task, answer) => {
    if (task.type !== 'measure') return;
    const { file: { sha256 }, path, format } = task;
    results.push(typeof answer === 'string' ? { sha256, path, format, status: answer === 'timeout' ? 'timeout' : 'crashed', error: answer, score: 0 } : answer as Result);
    progress?.(results.length, documents.length);
  });
  return results.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
}

// Has LibreOffice render those it has not rendered yet, and gives those that it could.
async function withReferences(documents: readonly CorpusDocument[]): Promise<CorpusDocument[]> {
  const missing = againstWord() ? [] : documents.filter(({ sha256 }) => !hasReference(sha256));
  if (missing.length) await renderAll(missing, { corpus: join(LAB, 'corpus'), output: join(LAB, 'reference'), temporary: join(LAB, 'tmp'), jobs: 2, log: console.log });
  const rendered = documents.filter(({ sha256 }) => hasReference(sha256));
  if (rendered.length < documents.length) console.log(`${documents.length - rendered.length} of ${documents.length} have no reference to compare with`);
  return rendered;
}

// A few documents are measured at once; more are a long job.
const FEW = 5;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sample: { type: 'string', default: '100' },
      all: { type: 'boolean' },
      format: { type: 'string', multiple: true },
      only: { type: 'string', multiple: true },
      written: { type: 'string', multiple: true },
      word: { type: 'boolean' },
      show: { type: 'string' },
      page: { type: 'string', default: '1' },
      height: { type: 'string', default: '1000' },
      sheet: { type: 'string', default: '24' },
      pictures: { type: 'string', default: '3' },
      jobs: { type: 'string', default: '3' },
      timeout: { type: 'string', default: '30' },
      against: { type: 'string' },
    },
  });
  const options: RunOptions = {
    jobs: Number(values.jobs), timeout: Number(values.timeout) * 1000, pictures: Number(values.pictures),
    progress: (done, of) => { if (process.stderr.isTTY || done % 100 === 0) process.stderr.write(`${done} of ${of}\r`); },
  };
  const app = positionals[0] as App;
  if (values.word) process.env.AGAINST = 'word';
  if (!APPS.includes(app) && !values.only && !values.word && !values.written && !values.show) throw new Error(`Say which: ${APPS.join(', ')}, or --only, --written or --show a document`);

  if (values.show) {
    const [file] = await findDocuments(values.show);
    if (!file) throw new Error(`There is no document ${values.show}`);
    await withReferences((await corpus()).filter(({ sha256 }) => sha256 === file.sha256));
    const output = join(LAB, 'tmp/compare', `${basename(file.path)}-${values.page}.png`);
    await runTasks([{ type: 'show', file, page: Number(values.page) - 1, output, height: Number(values.height) }], options, (_, answer) => console.log(answer));
    return;
  }
  if (values.only) {
    const wanted = new Set((await Promise.all(values.only.map(findDocuments))).flat().map(({ sha256 }) => sha256));
    const documents = (await corpus()).filter((document) => wanted.has(document.sha256) && (!app || document.app === app)).slice(0, 200);
    if (documents.length > FEW && await ranInQueue()) return;
    for (const result of await measureAll(await withReferences(documents), options)) console.log(details(result));
    return;
  }

  const report = async (documents: readonly CorpusDocument[], directory: string): Promise<void> => {
    const results = await measureAll(documents, options), date = new Date().toISOString().slice(0, 19).replaceAll(':', '');
    const before = await previous(directory, results, values.against), measure = await measureNow();
    await keep(directory, date, results, measure);
    console.log(summary(results, before, measure));
    const worst = results.filter(({ status }) => status === 'ok').slice(0, Number(values.sheet));
    if (!worst.length) return;
    const pictures = join(directory, date), byHash = new Map(documents.map((document) => [document.sha256, document]));
    await runTasks(worst.map((result) => ({ type: 'show', file: fileOf(byHash.get(result.sha256)!), page: worstPage(result), output: join(pictures, `${result.sha256}.png`), height: 500 })), options, () => {});
    console.log(`\nThe worst ${worst.length}: ${await contactSheet(pictures, worst)}`);
  };

  if (values.written) {
    if (await ranInQueue()) return;
    for (const what of values.written) {
      const all = (await writtenIn(what)).filter((document) => (!app || document.app === app) && (!values.format || values.format.includes(document.format)));
      const documents = await withReferences(varied(all).slice(0, values.all ? Infinity : Number(values.sample)));
      console.log(`\n== ${what}: ${documents.length} of ${all.length}`);
      if (documents.length) await report(documents, join(LAB, 'compare/written', what));
    }
    return;
  }

  if (values.word) {
    if (await ranInQueue()) return;
    await report((await corpus()).filter(({ sha256 }) => hasReference(sha256)), join(LAB, 'compare/against-word'));
    return;
  }

  const chosen = await sample(app, values.all ? Infinity : Number(values.sample), values.format);
  if (chosen.length > FEW && await ranInQueue()) return;
  const documents = values.all ? chosen.filter(({ sha256 }) => hasReference(sha256)) : await withReferences(chosen);
  await report(documents, join(LAB, 'compare', app));
}

await main();
