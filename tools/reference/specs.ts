/**
 * Fetches the specifications, unpacks what is packed inside them, writes a text version beside every PDF and an INDEX.md
 * of all of it.
 *
 *   node specs.ts                 # everything
 *   node specs.ts ecma-376        # one of specs.sources.json
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAB, fetchSources, listFiles, pool, run, unpack } from '../corpus/source.ts';
import type { Source } from '../corpus/source.ts';

export interface SpecSources {
  sources: Source[];
  /** Document name, without extension, to what it is about. */
  titles: Record<string, string>;
  /** Source to [pattern, replacement] pairs that give its files shorter paths; the first that fits is used. */
  layout: Record<string, [pattern: string, replacement: string][]>;
}

/** Unpacks zips within the directory, gives files their short paths, and turns PDFs into text. */
export async function prepare(directory: string, layout: SpecSources['layout'][string] = []): Promise<void> {
  const rules = layout.map(([pattern, replacement]) => [new RegExp(pattern), replacement] as const);
  for (const file of await listFiles(directory)) {
    if (!file.endsWith('.zip')) continue;
    await unpack(join(directory, file), join(directory, file.slice(0, -4)));
    await rm(join(directory, file));
  }
  const pdfs: string[] = [];
  for (const file of await listFiles(directory)) {
    const plain = join(dirname(file), basename(file).replace(/[[\]]/g, ''));
    const rule = rules.find(([pattern]) => pattern.test(plain));
    const name = rule ? plain.replace(...rule) : plain;
    if (name !== file) {
      await mkdir(dirname(join(directory, name)), { recursive: true });
      await rename(join(directory, file), join(directory, name));
    }
    if (name.endsWith('.pdf')) pdfs.push(join(directory, name));
  }
  await run('find', [directory, '-type', 'd', '-empty', '-delete']);
  await pool(pdfs, Math.max(1, availableParallelism() >> 1), async (pdf) => {
    await run('pdftotext', ['-layout', pdf, pdf.replace(/pdf$/, 'txt')]);
  });
}

const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** What is where, for a reader who will grep. */
export async function describeSpecs(root: string, { sources, titles }: SpecSources): Promise<string> {
  const lines = [
    '# Specifications',
    '',
    'Written by `tools/reference/specs.ts`. Every PDF has a text version beside it (`pdftotext -layout`; a form feed separates pages),',
    "for example `rg -n 'sprmPDyaLine' microsoft/MS-DOC.txt`.",
    '',
  ];
  for (const source of sources) {
    const files = await listFiles(join(root, source.name)).catch(() => []);
    if (!files.length) continue;
    lines.push(`## ${source.name}/`, '', `${source.note ?? ''}. License: ${source.license}.`, '');
    const siblings = Map.groupBy(files, dirname);
    for (const [directory, { length }] of siblings) if (length > 60) lines.push(`- \`${directory}/\` ${length} files`);
    for (const file of files) {
      // The text stands for its PDF.
      if (file.endsWith('.pdf') || siblings.get(dirname(file))!.length > 60) continue;
      const title = titles[basename(file).replace(/\.txt$/, '')];
      lines.push(`- \`${file}\` ${size((await stat(join(root, source.name, file))).size)}${title ? `: ${title}` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export async function main(names = process.argv.slice(2)): Promise<void> {
  const list = JSON.parse(
    await readFile(join(dirname(fileURLToPath(import.meta.url)), 'specs.sources.json'), 'utf8'),
  ) as SpecSources;
  const target = join(LAB, 'specs');
  const sources = names.length ? list.sources.filter(({ name }) => names.includes(name)) : list.sources;
  const { failed } = await fetchSources(sources, {
    target,
    finish: (directory, { name }) => prepare(directory, list.layout[name]),
    log: (line) => console.log(line),
  });
  await writeFile(join(target, 'INDEX.md'), await describeSpecs(target, list));
  if (failed.length) process.exitCode = 1;
}

if (import.meta.main) await main();
