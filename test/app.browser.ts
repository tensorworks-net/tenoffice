// Runs the smallest possible application (test/app/page.ts) in Chromium, on files of the corpus or on new ones, and says
// whether it works, how long everything takes and how much the browser had to load for it.
//
//   ./dev node test/app.browser.ts [docx xlsx pptx: parts of paths in the corpus] [--pictures directory]
//   ./dev node test/app.browser.ts --sample 30        so many of each application, of all formats: only what goes wrong, and the slowest
//   … --browser firefox (or webkit)
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import type { Page } from 'playwright';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import { sample } from '../tools/compare/sample.ts';
import { corpus } from '../tools/documents.ts';

const { values: { pictures, sample: size, browser: name }, positionals } = parseArgs({ allowPositionals: true, options: { pictures: { type: 'string' }, sample: { type: 'string' }, browser: { type: 'string', default: 'chromium' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'app/page.ts') }, bundle: true, splitting: true, minify: true, write: false, sourcemap: false,
  format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents])), files = new Map<string, Uint8Array>();
const loaded = new Set<string>();
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url), file = files.get(url);
  if (script) { loaded.add(url); response.setHeader('content-type', 'text/javascript').end(script); }
  else if (file) response.end(file);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const APPS = ['word', 'sheets', 'slides'] as const;
interface Outcome {
  readonly url: string;
  readonly result: Readonly<Record<string, unknown>>;
  readonly isWrong: boolean;
  readonly start: number;                  // bytes loaded before anything was opened
}

const weight = (): number => [...loaded].reduce((sum, name) => sum + gzipSync(scripts.get(name)!).length, 0);
let browser = await openBrowser(name), failed = false;
async function newPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1200 } });
  page.on('pageerror', (error) => { failed = true; console.log('error in the page:', error.stack ?? error.message); });
  page.on('console', (message) => { if (message.type() !== 'log') console.log(`console ${message.type()}:`, message.text()); });
  return page;
}
try {
  let page = await newPage();
  const open = async (app: string, { path, format }: { readonly path: string; readonly format: string }): Promise<Outcome> => {
    const url = `/${encodeURIComponent(app)}.${format}`;
    files.set(url, await readFile(join(LAB, 'corpus', path)));
    loaded.clear();
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.app');
    const start = weight(), late = new Promise<Outcome['result']>((done) => setTimeout(done, 90_000, { failed: 'not done after 90 seconds' }));
    const result = await Promise.race([late, page.evaluate(`app.${app}(${JSON.stringify(url)}).catch((error) => ({ failed: String(error) + (error.stack ?? "") }))`) as Promise<Outcome['result']>]);
    const isWrong = Boolean(result.failed) || result.problem !== undefined || result.same === false || result.kept === false || result.undone === false || result.keepsBob === false;
    return { url, result, isWrong, start };
  };
  const timesOf = async (): Promise<[string, number[]][]> => Object.entries(await page.evaluate('app.times') as Record<string, number[]>).map(([what, all]) => [what, all.toSorted((a, b) => a - b)]);

  if (size) {
    const slowest = new Map<string, [number, string][]>();
    for (const app of APPS) {
      const documents = await sample(app, Number(size)), wrong = new Map<string, string[]>();
      for (const document of documents) {
        let outcome;
        try { outcome = await open(app, document); } catch (error) { outcome = { isWrong: true, result: { failed: String(error) } }; }
        if (outcome.result.failed) {       // it may be busy for good, or gone
          await browser.close();
          browser = await openBrowser(name);
          page = await newPage();
        }
        if (outcome.isWrong) {
          const { failed: error, ...rest } = outcome.result, what = error ? String(error).split('\n')[0]! : JSON.stringify(Object.fromEntries(Object.entries(rest).filter(([, value]) => value === false || typeof value === 'string')));
          wrong.set(what, [...(wrong.get(what) ?? []), document.path]);
        }
        for (const [what, all] of await timesOf().catch(() => [])) slowest.set(what, [...(slowest.get(what) ?? []), [all[all.length >> 1]!, document.path] as [number, string]].sort(([a], [b]) => b - a));
      }
      console.log(`${app}: ${documents.length} documents, ${[...wrong.values()].flat().length} with something wrong`);
      for (const [what, paths] of wrong) console.log(`  ${paths.length} × ${what.slice(0, 300)}\n${paths.slice(0, 3).map((path) => `      ${path}`).join('\n')}`);
    }
    for (const [what, all] of slowest) console.log(`${what.padEnd(26)}${all[all.length >> 1]![0].toFixed(0).padStart(6)} ms, 95% within ${all[Math.floor(all.length / 20)]![0].toFixed(0)}, most ${all[0]![0].toFixed(0)}: ${all[0]![1]}`);
  } else {
    const documents = await corpus(), usual = ['.docx', '.xlsx', '.pptx'];
    for (const [i, app] of APPS.entries()) {
      const wanted = positionals[i] ?? usual[i]!, found = documents.find((document) => document.app === app && document.path.includes(wanted));
      if (!found) { console.log(`${app}: there is no ${wanted}`); failed = true; continue; }
      const { url, result, isWrong, start } = await open(app, found);
      if (isWrong) failed = true;
      console.log(`\n${app}: ${found.path}\n `, JSON.stringify(result));
      if (app === 'word') console.log('  pdf', JSON.stringify(await page.evaluate(`app.pdf(${JSON.stringify(url)}).catch((error) => ({ failed: String(error) + error.stack }))`)));
      for (const [what, all] of await timesOf()) console.log(`  ${what.padEnd(26)}${all[all.length >> 1]!.toFixed(1).padStart(8)} ms${all.length > 1 ? `, at most ${all.at(-1)!.toFixed(1)}` : ''}`);
      console.log(`  loaded ${(start / 1024).toFixed(0)} KB at first, ${(weight() / 1024).toFixed(0)} KB in all`);
      if (pictures) { await mkdir(pictures, { recursive: true }); await writeFile(join(pictures, `${app}.png`), await page.locator('canvas').screenshot()); }
    }
  }
} finally {
  await browser.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
