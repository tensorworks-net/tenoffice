/**
 * Writes index.json: every document of the corpus once, with what it is and what to expect of it.
 *
 *   node index.ts
 *   node index.ts --corpus ~/tenoffice/corpus --sources sources.json --output index.json
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { SOURCES, readSources } from './fetch.ts';
import { sniff } from './sniff.ts';
import type { App } from './sniff.ts';
import { LAB, listFiles, matcher, pool } from './source.ts';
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

/** Reads the corpus; of files with the same bytes, the one of the source named first counts. */
export async function indexCorpus(root: string, sources: Source[], width = 8): Promise<CorpusIndex> {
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
      const data = await readFile(join(root, path));
      const sha256 = createHash('sha256').update(data).digest('hex');
      const kind = sniff(data, extname(file).slice(1).toLowerCase());
      if (!kind) {
        // Plain .xml files were only taken along in case they are documents.
        if (extname(file).toLowerCase() !== '.xml') unrecognized.set(sha256, { path, sha256, size: data.length });
        return;
      }
      const own = flags.filter(([, matches]) => matches(file)).map(([flag]) => flag);
      const password = kind.flags.includes('encrypted') ? passwords.find(([, matches]) => matches(file))?.[0] : undefined;
      found[i] = {
        path,
        sha256,
        size: data.length,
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

export async function readIndex(path = join(LAB, 'corpus/index.json')): Promise<CorpusIndex> {
  return JSON.parse(await readFile(path, 'utf8')) as CorpusIndex;
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      corpus: { type: 'string', default: join(LAB, 'corpus') },
      sources: { type: 'string', default: SOURCES },
      output: { type: 'string' },
    },
  });
  const output = values.output ?? join(values.corpus, 'index.json');
  const index = await indexCorpus(values.corpus, await readSources(values.sources));
  await writeFile(`${output}.part`, JSON.stringify(index, null, '\t'));
  await rename(`${output}.part`, output);
  console.log(JSON.stringify({ ...index.counts, unrecognized: index.unrecognized.length }, null, 2));
}

if (import.meta.main) await main();
