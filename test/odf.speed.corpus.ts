// The OpenDocument files of the corpus that take the longest, and those that take the longest for how much XML they have:
// there something grows faster than the file.
//   ./dev node test/odf.speed.corpus.ts [--kind ods] [--least 0.5] [--show 15]        least: MB of XML
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readZip } from '../src/core/package/zip.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { speedOf, type Speed } from './odf.speed.ts';

const MOST = 120_000;                      // milliseconds for one file

if (!isMainThread) {
  parentPort!.postMessage(await speedOf(workerData as string).catch((error: unknown) => String(error).slice(0, 100)));
} else {
  const { values } = parseArgs({ options: { kind: { type: 'string', default: 'ods' }, least: { type: 'string', default: '0.5' }, show: { type: 'string', default: '15' } } });
  const sizeOf = (path: string): number => {
    try {
      const data = readFileSync(path);
      return values.kind.startsWith('f') ? data.length : [...readZip(data)].reduce((sum, [name, { size }]) => sum + (name.endsWith('.xml') ? size : 0), 0);
    } catch { return 0; }
  };
  const run = (path: string): Promise<Speed | string> => new Promise((resolve) => { // in a thread, for one that never ends has to be stopped
    const worker = new Worker(new URL(import.meta.url), { workerData: path, resourceLimits: { maxOldGenerationSizeMb: 3000 } });
    const end = (value: Speed | string): void => { clearTimeout(timer); void worker.terminate(); resolve(value); };
    const timer = setTimeout(() => end(`more than ${MOST / 1000} s`), MOST);
    worker.once('message', end).once('error', (error) => end(String(error).slice(0, 100)));
  });
  const found: { readonly path: string; readonly size: number; readonly speed: Speed | string }[] = [];
  for (const { path } of (await corpus()).filter(({ format, flags }) => format === values.kind && !flags.includes('corrupt') && !flags.includes('encrypted'))) {
    const file = join(LAB, 'corpus', path), size = statSync(file).size > 5000 ? sizeOf(file) / 1e6 : 0;
    if (size >= Number(values.least)) found.push({ path, size, speed: await run(file) });
  }
  const total = ({ speed }: (typeof found)[number]): number => (typeof speed === 'string' ? Infinity : speed.read + speed.write + speed.again);
  const list = (title: string, by: (one: (typeof found)[number]) => number): void => {
    console.log(`\n${title}`);
    for (const one of [...found].sort((a, b) => by(b) - by(a)).slice(0, Number(values.show))) {
      const { path, size, speed } = one;
      console.log(`${size.toFixed(1).padStart(7)} MB  ${typeof speed === 'string' ? speed : `${speed.read} + ${speed.write} + ${speed.again} ms, ${Math.round(total(one) / size)} a MB`}  ${path}`);
    }
  };
  console.log(`${found.length} files with at least ${values.least} MB`);
  list('The slowest: to read, to write, to read again', total);
  list('The slowest for their size', (one) => total(one) / one.size);
}
