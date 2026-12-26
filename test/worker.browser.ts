// Whether everything runs in a worker of a browser, and what it saves the page: for how long at a time that can do nothing
// else while a file is opened, laid out and saved.
//
//   ./dev light node test/worker.browser.ts sales.xlsx book.docx   100,000 rows and 1,000 pages that are made for it
//   ./dev long node test/worker.browser.ts                         the ten documents that take longest to read, and those
//   ./dev node test/worker.browser.ts <parts of paths>             others
//   … --browser firefox (or webkit)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { sheetOfSales } from '../examples/sheets/export.ts';
import { write } from '../src/index.ts';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { findDocuments } from '../tools/documents.ts';
import { book } from './book.ts';

const SLOWEST = ['word-stops-font-italic-widths', 'word-stops-font-widths', 'LargeDocument', 'bug65649', 'word-stops-more-widths-office', 'tdf122780', 'Find-and-remove-math-equation/.NET', '0087-docx', 'word-italic-widths', 'word-character-widths'];

const { values: { browser: name }, positionals } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { page: join(import.meta.dirname, 'worker/page.ts'), worker: join(import.meta.dirname, 'worker/worker.ts') }, bundle: true, splitting: true, minify: true, write: false,
  format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents])), files = new Map<string, () => Promise<Uint8Array>>();
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url), file = files.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else if (file) void file().then((data) => response.end(data));
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/page.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const browser = await openBrowser(name);
let failed = false;
console.log('milliseconds: how long it took, and for how long at a time the page could do nothing else');
console.log(['read in a worker', 'laid out in pauses', 'saved in a worker', '| read on the page', 'saved there', 'copying', 'and a letter', 'pages', 'KB'].map((title) => title.padStart(19)).join(''));
const MADE = new Map([['sales.xlsx', () => write(sheetOfSales())], ['book.docx', () => write(book(1000))]]);
for (const wanted of positionals.length ? positionals : [...SLOWEST, ...MADE.keys()]) {
  const make = MADE.get(wanted), [found] = make ? [{ path: wanted }] : await findDocuments(wanted);
  if (!found) { failed = true; console.log('not there:', wanted); continue; }
  const url = `/${encodeURIComponent(found.path.split('/').at(-1)!)}`, page = await browser.newPage();
  files.set(url, () => make?.() ?? readFile(found.path));
  // What goes wrong in a pause is thrown where nobody waits for it.
  const broken = new Promise<never>((_, reject) => page.on('pageerror', reject)), ask = (what: string): Promise<unknown> => Promise.race([page.evaluate(`app.${what}(${JSON.stringify(url)})`), broken]);
  broken.catch(() => {});
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.app');
    type Times = readonly [number, number] | undefined;
    const { opened, laid, saved, alone, aloneSaved, copied, changes, pages, size } = await ask('measure') as Record<'opened' | 'laid' | 'saved' | 'alone' | 'aloneSaved', Times> & { copied: number; changes?: number; pages?: number; size: number };
    console.log([opened, laid, saved, alone, aloneSaved].map((times) => (times ? times.join(', ') : '-').padStart(19)).join('') + copied.toFixed(1).padStart(19) + (changes?.toFixed(2) ?? '-').padStart(19) + String(pages ?? '').padStart(19) + String(Math.round(size / 1000)).padStart(19), wanted);
    const everything = await ask('everything') as { failed?: string; isPainted?: boolean };
    if (everything.failed || !everything.isPainted) failed = true;
    console.log('  all of it in the worker:', JSON.stringify(everything));
  } catch (error) {
    failed = true;
    console.log(wanted, (error as Error).stack);
  }
  await page.close();
}
await browser.close();
server.close();
console.log(failed ? 'Something is wrong' : 'All of it runs in a worker');
process.exitCode = failed ? 1 : 0;
