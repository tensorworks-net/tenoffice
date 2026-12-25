/**
 * Fetches the test documents named in sources.json. Start it again after a failure: what is done is skipped.
 *
 *   node fetch.ts                       # everything
 *   node fetch.ts poi libreoffice       # only these sources
 *   node fetch.ts --width 4 --target ~/tenoffice/corpus
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LAB, fetchSources } from './source.ts';
import type { Source } from './source.ts';

export const SOURCES = join(dirname(fileURLToPath(import.meta.url)), 'sources.json');

export async function readSources(path = SOURCES): Promise<Source[]> {
  return (JSON.parse(await readFile(path, 'utf8')) as { sources: Source[] }).sources;
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      sources: { type: 'string', default: SOURCES },
      target: { type: 'string', default: join(LAB, 'corpus') },
      width: { type: 'string', default: '3' },
    },
  });
  const all = await readSources(values.sources);
  const unknown = positionals.filter((name) => !all.some((source) => source.name === name));
  if (unknown.length) throw new Error(`no such source: ${unknown.join(', ')}`);
  const sources = positionals.length ? all.filter((source) => positionals.includes(source.name)) : all;
  const { fetched, failed } = await fetchSources(sources, {
    target: values.target,
    width: Number(values.width),
    log: (line) => console.log(line),
  });
  console.log(`${fetched.length} sources, ${fetched.reduce((sum, { files }) => sum + files, 0)} files, ${failed.length} failed`);
  for (const { source, error } of failed) console.log(`${source}: ${error}`);
  if (failed.length) process.exitCode = 1;
}

if (import.meta.main) await main();
