// A page that shows a list of stencils loads next to nothing for it, and for one that is opened no more than a small picture.
import { build } from 'esbuild';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { STENCILS } from './index.ts';

test('every stencil is small, and none is there before it is opened', { timeout: 60_000 }, async () => {
  const { outputFiles, metafile } = await build({ entryPoints: [join(import.meta.dirname, 'index.ts')], bundle: true, minify: true, splitting: true, metafile: true, write: false, format: 'esm', target: 'es2023', outdir: 'out', logLevel: 'silent', absWorkingDir: import.meta.dirname });
  const size = new Map(outputFiles.map(({ path, contents }) => [basename(path), gzipSync(contents).length / 1024])), entries = Object.entries(metafile.outputs).map(([path, { entryPoint = '' }]) => [basename(entryPoint, '.ts'), size.get(basename(path))!] as const);
  const kb = Object.fromEntries(entries.filter(([name]) => name).map(([name, one]) => [name, Math.round(one * 10) / 10]).sort(([, a], [, b]) => Number(b) - Number(a)));
  if (process.env['SIZES']) console.log(kb, 'in common', entries.filter(([name]) => !name).map(([, one]) => one.toFixed(1)).join(' + '));
  expect(kb['index']).toBeLessThan(2);
  for (const { id } of STENCILS) expect(kb[id], id).toBeLessThan(8);
});
