// How long OpenDocument files take to read, to write, and to read again.
//   node test/odf.speed.ts <file>
//   node test/odf.speed.corpus.ts     the slowest of the corpus, and those that take the longest for their size
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { Format, OfficeDocument } from '../src/core/document/document.ts';

export interface Speed { readonly read: number; readonly write: number; readonly again: number }

export async function speedOf(path: string): Promise<Speed> {
  const format = extname(path).slice(1), directory = /^f?od[tm]$|ott/.test(format) ? 'word/odt' : /s$/.test(format) ? 'sheets/ods' : 'slides/odp';
  const own = ((await import(`../src/${directory}/index.ts`)) as Record<string, Format<OfficeDocument>>)[format]!, data = new Uint8Array(readFileSync(path));
  const time = async <T>(work: () => T | Promise<T>): Promise<[T, number]> => { const from = performance.now(), value = await work(); return [value, Math.round(performance.now() - from)]; };
  const [document, read] = await time(() => own.read!(data)), [written, write] = await time(() => own.write!(document)), [, again] = await time(() => own.read!(written));
  return { read, write, again };
}

if (import.meta.main) {
  const { read, write, again } = await speedOf(process.argv[2] ?? '');
  console.log(`read ${read} ms, write ${write} ms, read again ${again} ms, ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
}
