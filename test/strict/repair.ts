// Whether Microsoft's applications open what we save without asking to repair it: documents of every format, read and written as one of
// theirs, are held against the schemas (<format>.validate.py) and the rules that no schema says (<format>.rules.py). Of what a file of the
// same format complains only that counts which it did not already as it was.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import type { Format } from '../../src/core/document/document.ts';
import { DocumentError } from '../../src/core/error.ts';
import { varied } from '../../tools/compare/sample.ts';
import type { CorpusDocument } from '../../tools/corpus/index.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { type App, corpus, openDocument } from '../../tools/documents.ts';

const run = promisify(execFile), PYTHON = join(homedir(), 'tenoffice/venv/bin/python'), BATCH = 24;
type Complaints = Readonly<Record<string, string>>; // and in which part of the file
type Written = NonNullable<Format<never>['write']>;

// `files`: how many of each format, 'docx=400,doc=250'. `unsound`: files broken on purpose, which are other scripts' concern.
export async function lookForRepairs(app: App, to: string, write: Written, defaults: { readonly files: string; readonly unsound: RegExp }): Promise<void> {
  const { values, positionals: wanted } = parseArgs({ allowPositionals: true, options: {
    files: { type: 'string', default: defaults.files }, largest: { type: 'string', default: '500' }, minutes: { type: 'string', default: '18' }, examples: { type: 'string', default: '3' }, keep: { type: 'boolean' },
  } });
  const all = varied((await corpus()).filter(({ path, size }) => (!wanted.length || wanted.some((part) => path.includes(part))) && !defaults.unsound.test(path) && size <= Number(values.largest) * 1000));
  const chosen = values.files.split(',').flatMap((one) => { const [format, count] = one.split('='); return all.filter((document) => document.format === format).slice(0, Number(count)); });
  const work = mkdtempSync(join(LAB, `tmp/${app}-strict-`)), start = Date.now(), checks = [`${to}.validate.py`, `${to}.rules.py`];
  const complaints = async (folder: string): Promise<ReadonlyMap<string, Complaints>> => {
    const found = await Promise.all(checks.map(async (check) => JSON.parse((await run(PYTHON, ['-I', join(import.meta.dirname, '..', check), '--json', folder], { maxBuffer: 1 << 28 })).stdout) as Record<string, Complaints>));
    return new Map([...new Set(found.flatMap(Object.keys))].map((file) => [file, Object.assign({}, ...found.map((one) => one[file])) as Complaints]));
  };

  const counts: Record<string, { files: number; good: number; bad: number; refused: number; crashed: number }> = {}, problems = new Map<string, string[]>();
  const note = (problem: string, example: string): void => { problems.set(problem, [...problems.get(problem) ?? [], example]); };
  let done = 0;
  for (; done < chosen.length && Date.now() - start < Number(values.minutes) * 60_000; done += BATCH) {
    const folders = ['before', 'after'].map((name) => join(work, name)) as [string, string], batch = new Map<string, CorpusDocument>();
    for (const folder of folders) { rmSync(folder, { recursive: true, force: true }); mkdirSync(folder); }
    for (const document of chosen.slice(done, done + BATCH)) {
      const { path, format, password } = document, count = counts[format] ??= { files: 0, good: 0, bad: 0, refused: 0, crashed: 0 }, name = `${batch.size}-${basename(path).replace(/\.\w+$/, '')}.${to}`;
      try {
        const opened = await openDocument(readFileSync(join(LAB, 'corpus', path)), path, password);
        if (opened.app !== app) continue;  // its name says that it is something else
        writeFileSync(join(folders[1], name), await write(opened.document as never));
        if (format === to && password === undefined) symlinkSync(join(LAB, 'corpus', path), join(folders[0], name));
        batch.set(name, document);
        count.files++;
      } catch (error) {
        if (error instanceof DocumentError) { count.refused++; continue; }
        count.crashed++;
        note(`crashed: ${(error as Error).stack?.split('\n').slice(0, 3).map((line) => line.trim()).join(' ')}`, path);
      }
    }
    const [before, after] = await Promise.all(folders.map(complaints));
    for (const [name, { path, format }] of batch) {
      const old = before!.get(name) ?? {}, fresh = Object.entries(after!.get(name) ?? {}).filter(([problem]) => !Object.hasOwn(old, problem));
      counts[format]![fresh.length ? 'bad' : 'good']++;
      for (const [problem, part] of fresh) note(problem, `${path} ${part}`);
    }
  }
  if (!values.keep) rmSync(work, { recursive: true, force: true });
  console.log(`${Math.min(done, chosen.length)} of ${chosen.length}`, counts);
  for (const [problem, examples] of [...problems].sort((a, b) => b[1].length - a[1].length)) console.log(`${examples.length} × ${problem}\n    ${examples.slice(0, Number(values.examples)).join('\n    ')}`);
}
