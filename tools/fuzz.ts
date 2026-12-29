// Damages documents of the corpus and sends them through the whole library: read, laid out, painted, written, read again.
// Whatever is in a file, reading it gives a document or a `DocumentError`, soon and without taking much memory, and with
// what was read all the rest works.
//
//   ./dev small node tools/fuzz.ts docx [--seed 1] [--number 200]      any format of the corpus, several, or `strict`. Also
//                                      html, mht, md, html-of-sheets, dbf, wk1, wk4, wb1, qpw, eth, prn, excalidraw and vdx, which are written from documents of the corpus first
//
//   --parts 'media/.*\.emf$'   damages only such parts, or streams, of the documents: pictures, fonts/, embeddings/
//   --files <part of a path>   takes only such documents
//   --largest 60               KB. Beyond 500 only with `./dev long`
//   --keep <directory>         writes the damaged files that something was wrong with, to try them again:
//   --one <file>               sends one file through as it is, damaged by whoever made it
//   --whole                    sends the largest documents through as they are
//   --lists                    long lists must not be handed over as arguments, of which there can only be so many: for this alone, it is slow
//
//   ./dev light node tools/fuzz.ts bombs [--files table]              small files that ask for much: tools/fuzz/bombs.ts
//
//   ./dev long node tools/fuzz.ts patterns --files src/word/            regular expressions that take too long: tools/fuzz/patterns.ts
//
// The same seed makes the same damage, as long as neither the corpus nor `tools/fuzz/` change.
import { type ChildProcess, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { entryOf } from '../src/core/entries.ts';
import { pick } from '../test/dice.ts';
import { LAB } from './corpus/source.ts';
import { sniff } from './corpus/sniff.ts';
import { type App, corpus } from './documents.ts';
import { damage, dice } from './fuzz/damage.ts';
import { MADE } from './fuzz/made.ts';
import type { Said, Try } from './fuzz/through.ts';

const LONGEST = 60, MOST = 1500; // seconds of the processor and MB, after which a try is ended

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    seed: { type: 'string', default: '1' }, number: { type: 'string', default: '200' }, parts: { type: 'string' }, files: { type: 'string', default: '' },
    largest: { type: 'string', default: '60' }, keep: { type: 'string' }, one: { type: 'string' },
    whole: { type: 'boolean' }, lists: { type: 'boolean' },
  },
});

// ---- one version of the sources ----

// A run takes an hour in which others go on with their work: it happens in a copy of the sources as they are when it begins.
const TMP = join(LAB, 'tmp'), HERE = join(import.meta.dirname, '..');
if (positionals[0] !== 'patterns' && !HERE.startsWith(TMP)) {
  const copy = join(TMP, `fuzz-${process.pid}`);
  for (const name of ['src', 'tools', 'test/dice.ts', 'package.json']) cpSync(join(HERE, name), join(copy, name), { recursive: true });
  symlinkSync(realpathSync(join(HERE, 'node_modules')), join(copy, 'node_modules'));
  const run = spawn(process.execPath, [join(copy, 'tools/fuzz.ts'), ...process.argv.slice(2)], { stdio: 'inherit' });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => run.kill(signal));
  const [code] = await once(run, 'exit') as [number | null];
  rmSync(copy, { recursive: true, force: true });
  process.exit(code ?? 1);
}

// ---- the process that does it ----

let child: ChildProcess | undefined;

const start = (): Promise<ChildProcess> => new Promise((resolve, reject) => {
  const started = fork(join(import.meta.dirname, 'fuzz/through.ts'), values.lists ? ['--lists'] : [], { execArgv: ['--max-old-space-size=1000'], serialization: 'advanced', stdio: ['ignore', 'inherit', 'ignore', 'ipc'] });
  started.once('message', () => resolve(started));
  started.once('exit', () => reject(new Error('The process does not start')));
});

// Seconds of the processor and MB of memory that a process has taken.
function takenBy(pid: number): readonly [seconds: number, mb: number] {
  try {
    const fields = readFileSync(`/proc/${pid}/stat`, 'latin1').replace(/^.*\) /, '').split(' ');
    return [(Number(fields[11]) + Number(fields[12])) / 100, Number(fields[21]) * 4096 / 2 ** 20];
  } catch { return [0, 0]; }
}

interface Outcome { readonly done?: 'read' | 'refused'; readonly warned?: boolean; readonly wrong: readonly { readonly step: string; readonly wrong: string }[] }

async function send(one: Try): Promise<Outcome> {
  const running = child ??= await start(), wrong: { step: string; wrong: string }[] = [], [began] = takenBy(running.pid!);
  let step = 'read';
  return new Promise((resolve) => {
    const finish = (outcome: Omit<Outcome, 'wrong'>): void => {
      clearInterval(watch);
      running.removeAllListeners();
      resolve({ ...outcome, wrong });
    };
    const end = (why: string): void => {
      wrong.push({ step, wrong: why });
      child = undefined;
      running.kill('SIGKILL');
      finish({});
    };
    const watch = setInterval(() => {
      const [seconds, mb] = takenBy(running.pid!);
      if (seconds - began > LONGEST) end('does not end');
      if (mb > MOST) end('takes more than a GB of memory');
    }, 100);
    running.on('message', (said: Said) => {
      if ('done' in said) finish(said);
      else if ('wrong' in said) wrong.push(said);
      else if ('took' in said) { if (values.one) console.log(`${said.step.padEnd(28)} ${said.took}`); } else step = said.step;
    });
    running.once('exit', () => end('the process ended: no memory left, or the stack'));
    running.send(one);
  });
}

// ---- what is tried ----

const appOf = (format: string): App => (/^(?:x|ods|ots|fods|csv|tsv|slk|dif|dbf|lotus|quattro|eth|prn|flat-xlsx)/.test(format) && format !== 'xml-word2003' ? 'sheets' : /^(?:p|odp|otp|fodp|flat-pptx)/.test(format) ? 'slides' : /^(?:vs|vd|vt|excalidraw)/.test(format) ? 'visio' : 'word');
const isEachTold = positionals[0] === 'bombs', failures = new Map<string, { count: number; first: string }>(), counts = { tried: 0, read: 0, warned: 0, refused: 0 };

async function attempt(one: Try, what: string, id: string): Promise<void> {
  const { done, warned, wrong } = await send(one);
  if (child && takenBy(child.pid!)[1] > MOST / 2) { child.removeAllListeners(); child.kill(); child = undefined; } // what it still holds is not the next one's fault
  if (isEachTold) console.log(`${id.padEnd(20)} ${done ?? 'ended'}${warned ? ', with warnings' : ''}${wrong.map(({ step, wrong }) => `\n    ${step}: ${wrong.split('\n').slice(0, 3).join(' ')}`).join('')}`);
  counts.tried++;
  if (done) counts[done]++;
  if (warned && done === 'read') counts.warned++;
  for (const { step, wrong: problem } of wrong) {
    const key = `${step}: ${problem.replace(/'[^'\n]*'/g, '…')}`, known = failures.get(key);
    failures.set(key, { count: (known?.count ?? 0) + 1, first: known?.first ?? `${id}: ${one.name}: ${what}` });
    if (!known && values.keep) writeFileSync(join(values.keep, `${id}${extname(one.name)}`), one.data);
  }
}

if (positionals[0] === 'patterns') {
  const { patternsOf, slowPatterns } = await import('./fuzz/patterns.ts');
  const patterns = patternsOf((path) => path.includes(values.files));
  let count = 0;
  for (const pattern of patterns) for (const { text, places, time, attack: { before, again } } of slowPatterns([pattern], true)) {
    console.log(`${time.toFixed(0).padStart(7)} ms for 3000 × ${JSON.stringify(again)} after ${JSON.stringify(before)}: ${text}\n            ${places.join(' ')}`);
    count++;
  }
  console.log(`${patterns.length} regular expressions, ${count} of them slow`);
  process.exit();
}

if (values.keep) mkdirSync(values.keep, { recursive: true });
if (positionals[0] === 'bombs') {
  const { BOMBS } = await import('./fuzz/bombs.ts');
  for (const [name, [format, make]] of Object.entries(BOMBS)) if (name.includes(values.files)) await attempt({ data: make(), app: appOf(format), format, name: `${name}.${format}` }, 'made to do harm', name);
} else if (values.one) {
  const data = readFileSync(values.one), found = sniff(data, extname(values.one).slice(1)), format = found?.format ?? extname(values.one).slice(1);
  await attempt({ data, app: appOf(format), format, name: basename(values.one) }, 'as it is', values.keep ? 'one' : '');
} else {
  const documents = (await corpus()).filter(({ size, password, path, flags }) => size < Number(values.largest) * 1000 && password === undefined && !flags.includes('encrypted') && path.includes(values.files));
  for (const wanted of positionals) {
    const made = entryOf(MADE, wanted), from = made?.from ?? wanted, files = documents.filter(({ format, flags }) => format === from || (from === 'strict' && flags.includes('strict')));
    if (!files.length) { console.log(`There are no ${wanted} files`); continue; }
    if (values.whole) {
      for (const { path, format } of files.toSorted((a, b) => b.size - a.size).slice(0, Number(values.number))) {
        await attempt({ data: new Uint8Array(readFileSync(join(LAB, 'corpus', path))), app: appOf(format), format, name: basename(path) }, path, basename(path));
      }
      continue;
    }
    for (let i = 0, seed = Number(values.seed); i < Number(values.number); i++, seed++) {
      const roll = dice(seed * 7919);
      for (let left = values.parts ? 60 : 3; left > 0; left--) {
        const { path, format } = pick(roll, files), source = new Uint8Array(readFileSync(join(LAB, 'corpus', path))), name = made ? `${basename(path)}.${made.format}` : basename(path);
        let damaged: ReturnType<typeof damage>;
        try {
          damaged = damage(made ? await made.make(source) : source, name, roll, values.parts === undefined ? undefined : new RegExp(values.parts, 'i'));
        } catch { continue; } // was damaged before
        if (!damaged) continue;
        await attempt({ data: damaged.data, app: made?.app ?? appOf(format), format: made?.format ?? format, name }, `${damaged.what}  (${path})`, `${wanted}-${seed}`);
        break;
      }
    }
  }
}
child?.removeAllListeners();
child?.kill();

for (const [problem, { count, first }] of [...failures].sort(([a], [b]) => (a < b ? -1 : 1))) console.log(`${count} × ${problem}\n    ${first}`);
console.log(`${positionals.join(' ')}: ${counts.tried} tried, ${counts.read} read (${counts.warned} with warnings), ${counts.refused} refused, ${failures.size} kinds of failures`);
