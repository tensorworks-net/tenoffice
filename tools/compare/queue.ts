// The server is shared, and long jobs wait for one of a few places there: see tools/queue.sh.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Runs this same command again as a long job, unless it is one already. Whether it has, and is therefore done.
export async function ranInQueue(): Promise<boolean> {
  if (readFileSync('/proc/self/cgroup', 'utf8').includes('/tenoffice.slice/')) return false;
  const job = spawn(join(import.meta.dirname, '../queue.sh'), [process.execPath, ...process.argv.slice(1)], { stdio: 'inherit' });
  // Who stops this one means the job.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => job.kill(signal));
  process.exitCode = await new Promise<number>((resolve, reject) => { job.on('error', reject).on('exit', (code) => resolve(code ?? 1)); });
  return true;
}
