// Runs tasks in several processes at once, so that a document that hangs, eats the memory or brings Node down costs
// only itself.
import { type ChildProcess, fork } from 'node:child_process';
import { join } from 'node:path';
import type { DocumentFile } from '../documents.ts';

export type Task =
  | { readonly type: 'measure'; readonly file: DocumentFile & { readonly sha256: string }; readonly path: string; readonly format: string; readonly pictures: number }
  | { readonly type: 'show'; readonly file: DocumentFile; readonly page: number; readonly output: string; readonly height: number };

export interface PoolOptions {
  readonly jobs: number;
  readonly timeout: number;                // milliseconds for a task
}

// What a task gives, or as text what became of its process.
type Answer = string | object;

export async function runTasks(tasks: readonly Task[], { jobs, timeout }: PoolOptions, done: (task: Task, answer: Answer) => void): Promise<void> {
  const waiting = tasks.values();
  await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, async () => {
    let worker: Worker | undefined;
    for (const task of waiting) {
      worker ??= await startWorker();
      const { answer, alive } = await worker.ask(task, timeout);
      if (!alive) worker = undefined;
      done(task, answer);
    }
    worker?.child.disconnect();
  }));
}

interface Worker {
  readonly child: ChildProcess;
  ask(task: Task, timeout: number): Promise<{ readonly answer: Answer; readonly alive: boolean }>;
}

async function startWorker(): Promise<Worker> {
  const child = fork(join(import.meta.dirname, 'worker.ts'), {
    execArgv: ['--max-old-space-size=2048', '--disable-warning=ExperimentalWarning'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let said = '';
  child.stderr!.on('data', (data: Buffer) => { said = (said + data).slice(-4000); });
  const answer = (timeout?: number) => new Promise<{ answer: Answer; alive: boolean }>((resolve) => {
    const finish = (answer: Answer, alive: boolean) => {
      clearTimeout(timer);
      child.off('message', message).off('exit', exit);
      resolve({ answer, alive });
    };
    const message = (answer: Answer) => finish(answer, true);
    const exit = (code: number | null, signal: string | null) => finish(lastWords(said) ?? `the process ended with ${signal ?? code}`, false);
    const timer = timeout === undefined ? undefined : setTimeout(() => { finish('timeout', false); child.kill('SIGKILL'); }, timeout);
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

const lastWords = (said: string): string | undefined =>
  (/heap out of memory/.test(said) ? 'out of memory' : said.split('\n').find((line) => /^\w*(Error|panicked)\b/.test(line)));
