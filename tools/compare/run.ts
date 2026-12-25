// Renders documents of the corpus with tenoffice and measures how far that is from LibreOffice's rendering.
//
//   ./dev node tools/compare/run.ts word                      a sample of 100
//   ./dev node tools/compare/run.ts word --sample 500 --format docx
//   ./dev node tools/compare/run.ts slides --all
//   ./dev node tools/compare/run.ts word --only tdf12345      those whose path has this in it, or whose hash begins so
//   ./dev node tools/compare/run.ts --show tdf12345 --page 2  one page: reference, ours and both, in one PNG to pull
//
// Runs of a sample are kept in ~/tenoffice/compare/<app>/, with a contact sheet of the worst, and compared with the one before.
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { type App, APPS, corpus, type DocumentFile, findDocuments } from '../documents.ts';
import type { MeasureOptions, Result } from './measure.ts';
import { referenceOf } from './reference.ts';
import { details, keep, summary } from './report.ts';
import { show } from './show.ts';

export interface Task {
  readonly file: DocumentFile & { readonly sha256: string };
  readonly about: { readonly path: string; readonly format: string };
  readonly options: MeasureOptions;
}

export interface RunOptions extends MeasureOptions {
  readonly jobs: number;
  readonly timeout: number;                // milliseconds for a document
  readonly progress?: (done: number, of: number) => void;
}

// Each document in one of several processes. One that takes too long loses its process.
export async function measureAll(documents: readonly CorpusDocument[], options: RunOptions): Promise<Result[]> {
  const results: Result[] = [];
  const waiting = [...documents].reverse();
  const work = async () => {
    let worker: Worker | undefined;
    for (let document = waiting.pop(); document; document = waiting.pop()) {
      const { sha256, path, format, password } = document;
      worker ??= await startWorker();
      const task: Task = { file: { sha256, password, path: join(LAB, 'corpus', path) }, about: { path, format }, options: { pictures: options.pictures } };
      const answer = await worker.ask(task, options.timeout);
      if (typeof answer === 'string') {
        worker = undefined;
        results.push({ sha256, path, format, status: answer === 'timeout' ? 'timeout' : 'crashed', error: answer, score: 0 });
      } else results.push(answer);
      options.progress?.(results.length, documents.length);
    }
    worker?.process.disconnect();
  };
  await Promise.all(Array.from({ length: Math.min(options.jobs, documents.length) }, work));
  return results.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
}

interface Worker {
  readonly process: ChildProcess;
  ask(task: Task, timeout: number): Promise<Result | string>; // a string is what became of the process
}

function startWorker(): Promise<Worker> {
  const child = fork(join(import.meta.dirname, 'worker.ts'), { execArgv: ['--max-old-space-size=2048', '--disable-warning=ExperimentalWarning'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let said = '';
  child.stderr!.on('data', (data: Buffer) => { said = (said + data).slice(-2000); });
  const answer = (timeout?: number) => new Promise<Result | string>((resolve) => {
    const timer = timeout && setTimeout(() => { child.kill('SIGKILL'); done('timeout'); }, timeout);
    const exited = (code: number | null, signal: string | null) => done(/heap out of memory/.test(said) ? 'out of memory' : `process ended with ${signal ?? code}: ${said.trim().split('\n').find((line) => /Error|panic/.test(line)) ?? ''}`);
    const done = (result: Result | string) => {
      clearTimeout(timer || undefined);
      child.off('message', done).off('exit', exited);
      resolve(result);
    };
    child.on('message', done).on('exit', exited);
  });
  return answer().then(() => ({
    process: child,
    ask(task, timeout) {
      const result = answer(timeout);
      child.send(task);
      return result;
    },
  }));
}

// The same documents each time, whatever else is added to the corpus: the order of their hashes is as good as random.
export async function sample(app: App, size: number, formats?: readonly string[]): Promise<CorpusDocument[]> {
  const documents = (await corpus())
    .filter((document) => document.app === app && (!formats || formats.includes(document.format)) && !document.flags.some((flag) => ['corrupt', 'encrypted', 'expected-fail'].includes(flag)))
    .sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  const chosen: CorpusDocument[] = [];
  for (const document of documents) {
    if (chosen.length >= size) break;
    if (existsSync(join(referenceOf(document.sha256), 'text.json')) && existsSync(join(referenceOf(document.sha256), 'meta.json'))) chosen.push(document);
  }
  return chosen;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sample: { type: 'string', default: '100' },
      all: { type: 'boolean' },
      format: { type: 'string', multiple: true },
      only: { type: 'string', multiple: true },
      show: { type: 'string' },
      page: { type: 'string', default: '1' },
      pictures: { type: 'string', default: '3' },
      jobs: { type: 'string', default: '4' },
      timeout: { type: 'string', default: '30' },
      against: { type: 'string' },
    },
  });
  const options: RunOptions = {
    jobs: Number(values.jobs), timeout: Number(values.timeout) * 1000, pictures: Number(values.pictures),
    progress: (done, of) => { if (process.stderr.isTTY || done % 100 === 0) process.stderr.write(`${done} of ${of}\r`); },
  };
  if (values.show) return show(values.show, Number(values.page) - 1);

  const app = positionals[0] as App;
  if (!APPS.includes(app) && !values.only) throw new Error(`Say which: ${APPS.join(', ')}, or --only or --show a document`);
  if (values.only) {
    const wanted = new Set((await Promise.all(values.only.map(findDocuments))).flat().map(({ sha256 }) => sha256));
    const documents = (await corpus()).filter((document) => wanted.has(document.sha256) && (!app || document.app === app));
    const rendered = documents.filter(({ sha256 }) => existsSync(join(referenceOf(sha256), 'text.json')));
    if (rendered.length < documents.length) console.log(`${documents.length - rendered.length} of ${documents.length} have no reference to compare with`);
    for (const result of await measureAll(rendered.slice(0, 200), options)) console.log(details(result));
    return;
  }
  const documents = await sample(app, values.all ? Infinity : Number(values.sample), values.format);
  if (!documents.length) throw new Error('There are no references for these yet: see tools/reference/README.md');
  const results = await measureAll(documents, options);
  const kept = await keep(app, results, values.against);
  console.log(summary(results, kept.before));
  console.log(`\n${kept.file}\n${kept.sheet}`);
}

if (import.meta.main) await main();
