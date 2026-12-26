// Going through many seeds, for tests that try things at random.
import { Worker } from 'node:worker_threads';

// The seeds of sessions, one after the other. One that does not come to an end is named and ended, for while it runs nothing else can
// see to that.
export function* sessions(first: number, count: number, seconds = 20): Generator<number, void> {
  const now = new BigInt64Array(new SharedArrayBuffer(16)); // which one runs, and since when
  const watch = new Worker(`
    const { workerData: now } = require('node:worker_threads'), { writeSync } = require('node:fs');
    setInterval(() => {
      if (!now[1] || Date.now() - Number(now[1]) < ${seconds * 1000}) return;
      writeSync(2, 'seed ' + now[0] + ' does not come to an end in ${seconds} seconds\\n');
      process.kill(process.pid, 'SIGKILL');
    }, 500)`, { eval: true, workerData: now });
  try {
    for (let seed = first; seed < first + count; seed++) {
      now.set([BigInt(seed), BigInt(Date.now())]);
      yield seed;
    }
  } finally {
    void watch.terminate();
  }
}
