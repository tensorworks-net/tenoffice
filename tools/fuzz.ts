// Damages documents of the corpus and sends them through the whole library: read, laid out, painted, written, read again.
// Whatever is in a file, reading it gives a document or a `DocumentError`, soon and without taking much memory, and with
// what was read all the rest works.
//
//   ./dev long node tools/fuzz.ts docx [--seed 1] [--number 200]      any format of the corpus, several, or `strict`
//
//   --parts 'media/.*\.emf$'   damages only such parts, or streams, of the documents: pictures, fonts/, embeddings/
//   --files <part of a path>   takes only such documents
//   --largest 60               KB
//   --keep <directory>         writes the damaged files that something was wrong with, to try them again:
//   --one <file>               sends one file through as it is, damaged by whoever made it
//
// The same seed makes the same damage, as long as neither the corpus nor `tools/fuzz/` change.
import { type ChildProcess, fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pick } from '../test/dice.ts';
import { LAB } from './corpus/source.ts';
import { sniff } from './corpus/sniff.ts';
import { type App, corpus } from './documents.ts';
import { damage, dice } from './fuzz/damage.ts';
import type { Said, Try } from './fuzz/through.ts';

const LONGEST = 20, MOST = 1500; // seconds of the processor and MB, after which a try is ended

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    seed: { type: 'string', default: '1' }, number: { type: 'string', default: '200' }, parts: { type: 'string' }, files: { type: 'string', default: '' },
    largest: { type: 'string', default: '60' }, keep: { type: 'string' }, one: { type: 'string' },
  },
});

// ---- the process that does it ----

let child: ChildProcess | undefined;

const start = (): Promise<ChildProcess> => new Promise((resolve, reject) => {
  const started = fork(join(import.meta.dirname, 'fuzz/through.ts'), { execArgv: ['--max-old-space-size=1000'], serialization: 'advanced', stdio: ['ignore', 'inherit', 'ignore', 'ipc'] });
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
      if (seconds - began > LONGEST * 3) end('does not end');
      if (mb > MOST) end('takes more than a GB of memory');
    }, 100);
    running.on('message', (said: Said) => {
      if ('done' in said) finish(said);
      else if ('wrong' in said) wrong.push(said);
      else step = said.step;
    });
    running.once('exit', () => end('the process ended: no memory left, or the stack'));
    running.send(one);
  });
}

// ---- what is tried ----

const appOf = (format: string): App => (/^(?:x|ods|ots|fods|csv|tsv|slk|dif|flat-xlsx)/.test(format) && format !== 'xml-word2003' ? 'sheets' : /^(?:p|odp|otp|fodp|flat-pptx)/.test(format) ? 'slides' : 'word');
const failures = new Map<string, { count: number; first: string }>(), counts = { tried: 0, read: 0, warned: 0, refused: 0 };

async function attempt(one: Try, what: string, id: string): Promise<void> {
  const { done, warned, wrong } = await send(one);
  counts.tried++;
  if (done) counts[done]++;
  if (warned && done === 'read') counts.warned++;
  for (const { step, wrong: problem } of wrong) {
    const key = `${step}: ${problem}`, known = failures.get(key);
    failures.set(key, { count: (known?.count ?? 0) + 1, first: known?.first ?? `${id}: ${one.name}: ${what}` });
    if (!known && values.keep) writeFileSync(join(values.keep, `${id}${extname(one.name)}`), one.data);
  }
}

if (values.keep) mkdirSync(values.keep, { recursive: true });
if (values.one) {
  const data = readFileSync(values.one), found = sniff(data, extname(values.one).slice(1)), format = found?.format ?? extname(values.one).slice(1);
  await attempt({ data, app: appOf(format), format, name: basename(values.one) }, 'as it is', 'one');
} else {
  const documents = (await corpus()).filter(({ size, password, path, flags }) => size < Number(values.largest) * 1000 && password === undefined && !flags.includes('encrypted') && path.includes(values.files));
  for (const wanted of positionals) {
    const files = documents.filter(({ format, flags }) => format === wanted || (wanted === 'strict' && flags.includes('strict')));
    if (!files.length) { console.log(`There are no ${wanted} files`); continue; }
    for (let i = 0, seed = Number(values.seed); i < Number(values.number); i++, seed++) {
      const roll = dice(seed * 7919);
      for (let left = values.parts ? 60 : 3; left > 0; left--) {
        const { path, format } = pick(roll, files), data = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
        let made: ReturnType<typeof damage>;
        try { made = damage(data, basename(path), roll, values.parts === undefined ? undefined : new RegExp(values.parts, 'i')); } catch { continue; } // was damaged before
        if (!made) continue;
        await attempt({ data: made.data, app: appOf(format), format, name: basename(path) }, `${made.what}  (${path})`, `${wanted}-${seed}`);
        break;
      }
    }
  }
}
child?.removeAllListeners();
child?.kill();

for (const [problem, { count, first }] of [...failures].sort(([a], [b]) => (a < b ? -1 : 1))) console.log(`${count} × ${problem}\n    ${first}`);
console.log(`${positionals.join(' ')}: ${counts.tried} tried, ${counts.read} read (${counts.warned} with warnings), ${counts.refused} refused, ${failures.size} kinds of failures`);
