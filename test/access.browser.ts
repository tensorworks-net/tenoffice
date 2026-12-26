// Whether what we say of documents to those who do not see them (core/access) is sound: axe-core looks for faults in the elements
// and in the browser's own tree of them, every piece of text has to be where it is on the canvas, what is written has to come and touch
// nothing else, and it must not take long.
//
//   ./dev node test/access.browser.ts [parts of paths in the corpus] [--pictures directory] [--tree]     these files, with details
//   ./dev node test/access.browser.ts --sample 30 [--app word]                                          so many of each application
//   … --browser firefox (or webkit), --pages 3
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { AxeResults } from 'axe-core';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import { sample } from '../tools/compare/sample.ts';
import { corpus, type App } from '../tools/documents.ts';

const { values: { pictures, tree, sample: size, app: only, browser: name, pages: most }, positionals } = parseArgs({ allowPositionals: true, options: {
  pictures: { type: 'string' }, tree: { type: 'boolean', default: false }, sample: { type: 'string' }, app: { type: 'string' }, browser: { type: 'string', default: 'chromium' }, pages: { type: 'string', default: '3' },
} });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'access/page.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents])), files = new Map<string, Uint8Array>();
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url), file = files.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else if (file) response.end(file);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><html lang=en><meta charset=utf-8><title>x</title><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

// What the author of a document decides, not who shows it: its headings.
const AUTHORS: ReadonlySet<string> = new Set(['page-has-heading-one', 'heading-order']);
const APPS = ['word', 'slides', 'sheets'] as const;
interface PageTimes { readonly nodes: number; readonly tree: number; readonly layer: number; readonly again: number; readonly style: number; readonly paint: number }
interface Step extends Omit<PageTimes, 'nodes' | 'again' | 'paint'> { readonly page: number; readonly count: number; readonly come: number; readonly gone: number; readonly touched: number; readonly wrong?: string }
interface Opened { readonly pages?: readonly PageTimes[]; readonly skipped?: string }
interface Places { readonly count: number; readonly left: readonly number[]; readonly top: readonly number[]; readonly right: readonly number[]; readonly worst: readonly object[] }

const documents = size ? (await Promise.all(APPS.filter((app) => !only || app === only).map((app) => sample(app, Number(size))))).flat()
  : (await corpus()).filter(({ path }) => positionals.some((part) => path.includes(part))).slice(0, 5);
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js'), faults = new Map<string, string[]>(), all: (PageTimes & { readonly app: App; readonly path: string })[] = [], places: (Places & { readonly path: string })[] = [];
const steps: (Step & { readonly path: string })[] = [];
const fault = (what: string, path: string): void => { faults.set(what, [...(faults.get(what) ?? []), path]); };
let browser = await openBrowser(name);
try {
  for (const { path, password, app, format } of documents) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } }), url = `/file.${format}`;
    try {
      page.on('pageerror', (error) => { fault(`error in the page: ${error.message}`, path); });
      files.set(url, await readFile(join(LAB, 'corpus', path)));
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      await page.waitForFunction('globalThis.app');
      const late = new Promise<never>((_, fail) => { setTimeout(fail, 60_000, new Error('not done after a minute')).unref(); });
      const opened = await Promise.race([late, page.evaluate(`app.open(${JSON.stringify(url)}, ${Number(most)}, ${JSON.stringify(password)})`) as Promise<Opened>]);
      if (!opened.pages) { console.log(`${path} is left out: ${opened.skipped!}`); continue; }
      all.push(...opened.pages.map((times) => ({ ...times, app, path })));
      const found = await page.evaluate('app.places()') as Places, lost = await page.evaluate('app.lost()') as string[];
      places.push({ ...found, path });
      if (lost.length) fault('cannot be found again from its position', `${path}: ${lost.length}, ${lost[0]!}`);
      await page.addScriptTag({ path: axe });
      const { violations, incomplete } = await page.evaluate('axe.run(document, { resultTypes: ["violations", "incomplete"], rules: { "color-contrast": { enabled: false } } })') as AxeResults;
      for (const { id, help, nodes } of violations) if (!AUTHORS.has(id)) fault(`${id}: ${help}`, `${path}: ${nodes.length}, ${nodes[0]!.html.slice(0, 200)} ${nodes[0]!.any.concat(nodes[0]!.all, nodes[0]!.none).map(({ message }) => message).join(' ')}`);
      for (const what of await page.evaluate('app.reached()') as string[]) fault('is not reached', `${path}: ${what}`);
      for (const what of await page.evaluate('app.turned()') as string[]) fault('is not the same after another page', `${path}: ${what}`);
      const written = await page.evaluate('app.edits()') as Step[];
      steps.push(...written.map((step) => ({ ...step, path })));
      for (const { wrong } of written) if (wrong) { fault('after writing the elements are others than they would be', `${path}: ${wrong}`); break; }
      if (!size) {
        console.log(path, JSON.stringify({ ...opened, places: found, written, incomplete: incomplete.map(({ id, nodes }) => `${id} ${nodes.length} ${nodes[0]!.html.slice(0, 160)}`) }, undefined, 1));
        if (tree) console.log(await page.locator('main').ariaSnapshot());
        if (pictures) {
          await mkdir(pictures, { recursive: true });
          await page.evaluate('app.reveal()');
          await writeFile(join(pictures, 'access.png'), await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: 1100, height: 1200 } }));
        }
      }
    } catch (error) {
      fault(`failed: ${String(error).split('\n')[0]!}`, path);
      if (!browser.isConnected()) browser = await openBrowser(name);
    } finally {
      await page.close({ runBeforeUnload: false }).catch(() => undefined);
    }
  }
} finally {
  await browser.close();
  server.close();
}

const share = (values: readonly number[], part: number): string => (values.toSorted((a, b) => a - b)[Math.floor(values.length * part)] ?? 0).toFixed(2);
console.log(`${documents.length} documents, ${all.length} pages, ${all.reduce((sum, { nodes }) => sum + nodes, 0)} nodes`);
for (const what of ['tree', 'layer', 'again', 'style', 'paint'] as const) {
  const values = all.map((times) => times[what]), slowest = all.toSorted((a, b) => b[what] - a[what])[0];
  console.log(`${what.padEnd(8)} ms a page: half within ${share(values, 0.5)}, 95% within ${share(values, 0.95)}, at most ${share(values, 0.9999)} (${slowest?.path}, ${slowest?.nodes} nodes)`);
}
for (const what of ['tree', 'layer', 'style', 'come', 'gone', 'touched'] as const) {
  const values = steps.map((step) => step[what]), most = steps.toSorted((a, b) => b[what] - a[what])[0];
  console.log(`after a letter, ${what.padEnd(8)} half within ${share(values, 0.5)}, 95% within ${share(values, 0.95)}, at most ${share(values, 0.9999)} (${most?.path}, page ${most?.page}, of ${most?.count})`);
}
for (const side of ['left', 'top', 'right'] as const) {
  console.log(`${side.padEnd(8)} points off, 95% of the pieces of a document: ${places.toSorted((a, b) => b[side][1]! - a[side][1]!).slice(0, 4).map((one) => `${one[side][1]} ${one.path}`).join(', ')}; middle ${share(places.map((one) => one[side][1]!), 0.5)}`);
}
for (const [what, where] of faults) console.log(`FAULT ${where.length} × ${what}\n${where.slice(0, 4).map((one) => `      ${one}`).join('\n')}`);
if (!faults.size) console.log('no faults');
process.exitCode = faults.size ? 1 : 0;
