/**
 * Writes index.json: every document of the corpus once, with what it is and what to expect of it.
 *
 *   node index.ts
 *   node index.ts --corpus ~/tenoffice/corpus --sources sources.json --output index.json
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { SOURCES, readSources } from './fetch.ts';
import { sniff } from './sniff.ts';
import type { App, Sniffed } from './sniff.ts';
import { LAB, listFiles, matcher, pool, sha256 } from './source.ts';
import type { Source } from './source.ts';

export interface CorpusDocument {
  /** Relative to the corpus directory. */
  path: string;
  sha256: string;
  size: number;
  /** By content: docx, xls, fods, xml-excel2003, … See sniff.ts. */
  format: string;
  app: App;
  source: string;
  license: string;
  /** encrypted, macro, strict (OOXML), corrupt, legacy (before Office 97), expected-fail. */
  flags: string[];
  /** Passwords that are known to open an encrypted file. */
  password?: string;
  /** Other places with the same bytes. */
  copies?: string[];
}

export interface CorpusIndex {
  generated: string;
  root: string;
  counts: {
    documents: number;
    copies: number;
    byFormat: Record<string, number>;
    byApp: Record<string, number>;
    bySource: Record<string, number>;
    byFlag: Record<string, number>;
  };
  documents: CorpusDocument[];
  /** Files with an office extension that hold something else, or nothing readable. */
  unrecognized: { path: string; sha256: string; size: number }[];
}

const tally = (names: Iterable<string>) => {
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([, a], [, b]) => b - a));
};

interface Seen {
  size: number;
  modified: number;
  sha256: string;
  kind?: Sniffed;
}

/** What earlier runs found out about files, so that only new ones are read. Void when sniff.ts has changed. */
export interface Memory {
  sniffer: string;
  files: Record<string, Seen>;
}

export async function readMemory(path: string): Promise<Memory> {
  const sniffer = await sha256(join(dirname(fileURLToPath(import.meta.url)), 'sniff.ts'));
  const memory = await readFile(path, 'utf8').then((text) => JSON.parse(text) as Memory, () => undefined);
  return memory?.sniffer === sniffer ? memory : { sniffer, files: {} };
}

/** Reads the corpus; of files with the same bytes, the one of the source named first counts. */
export async function indexCorpus(root: string, sources: Source[], memory: Memory, width = 2): Promise<CorpusIndex> {
  const look = async (path: string): Promise<Seen> => {
    const { size, mtimeMs: modified } = await stat(join(root, path));
    const before = memory.files[path];
    if (before?.size === size && before.modified === modified) return before;
    const data = await readFile(join(root, path));
    const kind = sniff(data, extname(path).slice(1).toLowerCase());
    return (memory.files[path] = { size, modified, sha256: createHash('sha256').update(data).digest('hex'), kind });
  };
  const documents = new Map<string, CorpusDocument>();
  const unrecognized = new Map<string, CorpusIndex['unrecognized'][number]>();
  const present = new Set(await readdir(root));
  for (const source of sources) {
    if (!present.has(source.name)) continue;
    const flags = Object.entries(source.flags ?? {}).map(([flag, globs]) => [flag, matcher(globs)] as const);
    const passwords = Object.entries(source.passwords ?? {}).map(([password, globs]) => [password, matcher(globs)] as const);
    const found: (CorpusDocument | undefined)[] = [];
    const files = await listFiles(join(root, source.name));
    await pool(files.entries(), width, async ([i, file]) => {
      const path = join(source.name, file);
      const { size, sha256, kind } = await look(path);
      if (!kind) {
        // Plain .xml files were only taken along in case they are documents.
        if (extname(file).toLowerCase() !== '.xml') unrecognized.set(sha256, { path, sha256, size });
        return;
      }
      const own = flags.filter(([, matches]) => matches(file)).map(([flag]) => flag);
      const password = kind.flags.includes('encrypted') ? passwords.find(([, matches]) => matches(file))?.[0] : undefined;
      found[i] = {
        path,
        sha256,
        size,
        format: kind.format,
        app: kind.app,
        source: source.name,
        license: source.license,
        flags: [...new Set([...kind.flags, ...own])].sort(),
        ...(password ? { password } : {}),
      };
    });
    for (const document of found) {
      if (!document) continue;
      const first = documents.get(document.sha256);
      if (!first) documents.set(document.sha256, document);
      else {
        (first.copies ??= []).push(document.path);
        first.password ??= document.password;
      }
    }
  }
  const list = [...documents.values()];
  return {
    generated: new Date().toISOString(),
    root,
    counts: {
      documents: list.length,
      copies: list.reduce((sum, { copies }) => sum + (copies?.length ?? 0), 0),
      byFormat: tally(list.map(({ format }) => format)),
      byApp: tally(list.map(({ app }) => app)),
      bySource: tally(list.map(({ source }) => source)),
      byFlag: tally(list.flatMap(({ flags }) => flags)),
    },
    documents: list,
    unrecognized: [...unrecognized.values()],
  };
}

/** With TENOFFICE_SMALL (`./dev small`) only what is on every server, so that a sample is the same on each of them. */
export async function readIndex(path = join(LAB, 'corpus/index.json')): Promise<CorpusIndex> {
  const index = JSON.parse(await readFile(path, 'utf8')) as CorpusIndex;
  return process.env['TENOFFICE_SMALL'] ? { ...index, documents: index.documents.filter(({ size }) => size <= 500_000) } : index;
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      corpus: { type: 'string', default: join(LAB, 'corpus') },
      sources: { type: 'string', default: SOURCES },
      output: { type: 'string' },
      jobs: { type: 'string', default: '2' },
      memory: { type: 'string', default: join(LAB, 'cache/index.json') },
    },
  });
  const output = values.output ?? join(values.corpus, 'index.json');
  const memory = await readMemory(values.memory);
  const index = await indexCorpus(values.corpus, await readSources(values.sources), memory, Number(values.jobs));
  await writeFile(values.memory, JSON.stringify(memory));
  await writeFile(`${output}.part`, JSON.stringify(index, null, '\t'));
  await rename(`${output}.part`, output);
  console.log(JSON.stringify({ ...index.counts, unrecognized: index.unrecognized.length }, null, 2));
}

if (import.meta.main) await main();
