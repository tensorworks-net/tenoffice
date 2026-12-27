// Runs tasks in several processes at once, so that a document that hangs, eats the memory or brings Node down costs
// only itself.
import { type ChildProcess, fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DocumentFile } from '../documents.ts';
import type { Conversion, Converted } from './conversion.ts';

export type Task =
  | { readonly type: 'measure'; readonly file: DocumentFile & { readonly sha256: string }; readonly path: string; readonly format: string; readonly pictures: number }
  | { readonly type: 'show'; readonly file: DocumentFile; readonly page: number; readonly output: string; readonly height: number }
  | { readonly type: 'pdf'; readonly file: DocumentFile; readonly path: string; readonly output: string }
  | { readonly type: 'charts'; readonly files: readonly (DocumentFile & { readonly sha256: string })[]; readonly output: string; readonly written?: 'pptx' | 'odp' } // each chart beside a picture of it
  | { readonly type: 'convert'; readonly file: DocumentFile & { readonly sha256: string }; readonly format: string; readonly to: string; readonly output: string }
  | { readonly type: 'judge'; readonly about: Converted; readonly conversion: Conversion; readonly pictures: number };

export interface PoolOptions {
  readonly jobs: number;
  readonly timeout: number;                // milliseconds of computing for a task; the clock says more about how busy the server is
}

// What a task gives, or as text what became of its process.
type Answer = string | object;

export function runTasks(tasks: readonly Task[], options: PoolOptions, done: (task: Task, answer: Answer) => void): Promise<void> {
  return runInPool(join(import.meta.dirname, 'worker.ts'), tasks, options, done);
}

export async function runInPool<T extends object>(file: string, tasks: readonly T[], { jobs, timeout }: PoolOptions, done: (task: T, answer: Answer) => void): Promise<void> {
  const waiting = tasks.values();
  await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, async () => {
    let worker: Worker | undefined;
    for (const task of waiting) {
      worker ??= await startWorker(file).catch(() => afterChange(file));
      const { answer, alive } = await worker.ask(task, timeout);
      if (!alive) worker = undefined;
      done(task, answer);
    }
    worker?.child.disconnect();
  }));
}

// A worker reads the sources as they are now, which may be in the middle of somebody's change.
async function afterChange(file: string): Promise<Worker> {
  await new Promise((resolve) => { setTimeout(resolve, 60_000); });
  return startWorker(file);
}

interface Worker {
  readonly child: ChildProcess;
  ask(task: object, timeout: number): Promise<{ readonly answer: Answer; readonly alive: boolean }>;
}

async function startWorker(file: string): Promise<Worker> {
  const child = fork(file, {
    execArgv: ['--max-old-space-size=1024', '--disable-warning=ExperimentalWarning'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let said = '';
  child.stderr!.on('data', (data: Buffer) => { said = (said + data).slice(-4000); });
  const answer = (timeout?: number) => new Promise<{ answer: Answer; alive: boolean }>((resolve) => {
    const finish = (answer: Answer, alive: boolean) => {
      clearInterval(timer);
      child.off('message', message).off('exit', exit);
      resolve({ answer, alive });
    };
    const message = (answer: Answer) => finish(answer, true);
    const exit = (code: number | null, signal: string | null) => finish(lastWords(said) ?? `the process ended with ${signal ?? code}`, false);
    let before = computing(child.pid), idle = 0;
    const end = before.time + (timeout ?? Infinity);
    const timer = timeout === undefined ? undefined : setInterval(() => {
      const now = computing(child.pid);
      // One that waits for something that never comes computes nothing. Neither does one that has to wait for a processor.
      idle = now.asleep && now.time === before.time ? idle + TICK : 0;
      before = now;
      if (now.time < end && idle < 4 * timeout) return;
      finish('timeout', false);
      child.kill('SIGKILL');
    }, TICK);
    child.on('message', message).on('exit', exit);
  });
  const started = await answer();
  if (!started.alive) throw new Error(`No worker could be started: ${said}`);
  return {
    child,
    ask(task, timeout) {
      said = '';
      const result = answer(timeout);
      child.send(task);
      return result;
    },
  };
}

const TICK = 500;

// How long a process has kept processors busy, in milliseconds, and whether it wants none now.
function computing(pid: number | undefined): { readonly time: number; readonly asleep: boolean } {
  try {
    const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ');
    return { asleep: fields[0] === 'S', time: (Number(fields[11]) + Number(fields[12])) * 10 }; // Linux counts in hundredths of a second
  } catch {
    return { asleep: true, time: 0 };      // it has just ended
  }
}

const lastWords = (said: string): string | undefined =>
  (/heap out of memory/.test(said) ? 'out of memory' : said.split('\n').find((line) => /^\w*(Error|panicked)\b/.test(line)));
