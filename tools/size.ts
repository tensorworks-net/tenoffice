// What a web page has to load for each thing it may want from tenoffice: minified and compressed, first what is loaded at
// once, then what is loaded when it is needed.
//
//   ./dev node tools/size.ts                  all entry points
//   ./dev node tools/size.ts word sheets/edit [--why core/chart]    these; and which files bring that part in at once
//   ./dev node tools/size.ts word sheets/edit --parts               and what they consist of, minified but not compressed
//   ./dev node tools/size.ts core/edit --only editAlone --later Editor    what is left for a page that imports only this from it,
//                                                                         and that when it is needed
import { build, type Metafile } from 'esbuild';
import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

const source = resolve(import.meta.dirname, '../src');

export interface EntrySize {
  readonly entry: string;                  // 'word/layout', '' for what opens anything
  readonly initial: number;                // bytes, compressed
  readonly later: number;
  readonly files: readonly string[];       // the sources that are loaded at once
}

// The entry points that package.json exports: every directory with an index.ts.
export const entryPoints = (): string[] =>
  readdirSync(source, { recursive: true, encoding: 'utf8' })
    .filter((name) => /(^|\/)index\.ts$/.test(name))
    .map((name) => name.replace(/\/?index\.ts$/, ''))
    .sort();

// Of a page with all of it, or with these names only, and others in a part that it loads when it needs them.
export async function entrySize(entry: string, only?: string, later?: string): Promise<EntrySize & { readonly metafile: Metafile }> {
  const part = (names: string): { readonly contents: string; readonly resolveDir: string } => ({ contents: `export { ${names} } from './${entry}/index.ts';`, resolveDir: source });
  const page = only && { ...part(only), contents: part(only).contents + (later ? `export const load = () => import('later:');` : '') };
  const { outputFiles, metafile } = await build({
    ...(page ? { stdin: page } : { entryPoints: { entry: join(source, entry, 'index.ts') } }),
    plugins: later ? [{ name: 'later', setup: (build) => {
      build.onResolve({ filter: /^later:$/ }, () => ({ path: 'part', namespace: 'later' }));
      build.onLoad({ filter: /./, namespace: 'later' }, () => part(later));
    } }] : [],
    bundle: true, minify: true, splitting: true, metafile: true, write: false,
    format: 'esm', platform: 'browser', target: 'es2023', outdir: 'out', logLevel: 'silent', absWorkingDir: source,
  });
  const name = (path: string) => relative(source, path);
  const packed = new Map(outputFiles.map(({ path, contents }) => [name(path), gzipSync(contents).length]));
  const first = Object.keys(metafile.outputs).find((path) => metafile.outputs[path]!.entryPoint === (only ? '<stdin>' : join(entry, 'index.ts')))!;
  const initial = new Set([first]);
  for (const output of initial) { // grows as it goes
    for (const { path, kind } of metafile.outputs[output]!.imports) if (kind === 'import-statement') initial.add(path);
  }
  const sum = (paths: Iterable<string>) => [...paths].reduce((total, path) => total + (packed.get(path) ?? 0), 0);
  return {
    entry, metafile,
    initial: sum(initial),
    later: sum(Object.keys(metafile.outputs).filter((path) => !initial.has(path))),
    files: [...initial].flatMap((path) => Object.keys(metafile.outputs[path]!.inputs)).sort(),
  };
}

// The shortest chain of imports from the entry point to a file of the part in question.
export function chainTo(metafile: Metafile, entry: string, part: string): string[] | undefined {
  const start = join(entry, 'index.ts'), from = new Map<string, string | undefined>([[start, undefined]]);
  for (const [file] of from) {
    if (file.startsWith(part) && file !== start) {
      const chain = [];
      for (let at: string | undefined = file; at; at = from.get(at)) chain.unshift(at);
      return chain;
    }
    for (const { path, kind } of metafile.inputs[file]?.imports ?? []) if (kind === 'import-statement' && !from.has(path)) from.set(path, file);
  }
  return undefined;
}

// What is loaded at once, by directory: minified bytes, the largest first.
export function partsOf(metafile: Metafile, files: readonly string[]): [directory: string, bytes: number][] {
  const parts = new Map<string, number>(), own = new Set(files);
  for (const { inputs } of Object.values(metafile.outputs)) {
    for (const [file, { bytesInOutput }] of Object.entries(inputs)) if (own.has(file)) parts.set(dirname(file), (parts.get(dirname(file)) ?? 0) + bytesInOutput);
  }
  return [...parts].sort(([, a], [, b]) => b - a);
}

if (import.meta.main) {
  const { values: { why, parts, only, later: names }, positionals: wanted } = parseArgs({ allowPositionals: true, options: { why: { type: 'string' }, parts: { type: 'boolean' }, only: { type: 'string' }, later: { type: 'string' } } });
  const kilobytes = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`.padStart(10);
  console.log(`${'entry point'.padEnd(34)}${'at once'.padStart(10)}${'later'.padStart(10)}`);
  for (const entry of wanted.length ? wanted : entryPoints()) {
    try {
      const { initial, later, files, metafile } = await entrySize(entry, only, names);
      console.log(`${(entry || '(anything)').padEnd(34)}${kilobytes(initial)}${kilobytes(later)}`);
      if (why) console.log(`    ${chainTo(metafile, entry, why)?.join(' → ') ?? `nothing of ${why}`}`);
      if (parts) for (const [directory, bytes] of partsOf(metafile, files).slice(0, 15)) console.log(`    ${directory.padEnd(30)}${kilobytes(bytes)}`);
    } catch (error) {
      console.log(`${entry.padEnd(34)}  does not build: ${String(error).split('\n')[1] ?? error}`);
    }
  }
}
