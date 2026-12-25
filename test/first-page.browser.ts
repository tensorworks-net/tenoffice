// What a browser loads until the first page of a Word document is there, and what that consists of: of a page that only shows
// it, and of one in which it is edited. In Chromium, because what is loaded with import() depends on the document.
//
//   ./dev light node test/first-page.browser.ts --fonts <what tools/fonts/pack.ts made>
//   … --why core/chart        what brings that part in, for each page
//   … --modules               every module by itself, not only their directories
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { invoice } from '../examples/word/invoice.ts';
import { letter } from '../examples/word/letter.ts';
import { report } from '../examples/word/report.ts';
import { write } from '../src/index.ts';
import { openBrowser } from '../tools/browser.ts';

const MOST = { show: 200, edit: 300 };     // KB that we allow, compressed
const { values: { why, modules, fonts = join(homedir(), 'tenoffice/font-pack') } } = parseArgs({ options: { why: { type: 'string' }, modules: { type: 'boolean' }, fonts: { type: 'string' } } });
const ROOT = join(import.meta.dirname, '..');

const { outputFiles, metafile } = await build({
  entryPoints: { show: join(import.meta.dirname, 'first-page/show.ts'), edit: join(import.meta.dirname, 'first-page/edit.ts') }, bundle: true, splitting: true, minify: true, write: false, metafile: true,
  format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error', absWorkingDir: ROOT,
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const outputs = new Map(Object.entries(metafile.outputs).map(([path, output]) => [`/${path.split('/').at(-1)}`, output]));
let file: Uint8Array = new Uint8Array();
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url), font = join(fonts, url.slice('/fonts/'.length));
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else if (url === '/document.docx') response.end(file);
  else if (url.startsWith('/fonts/')) { if (existsSync(font)) void readFile(font).then((data) => response.end(data)); else response.writeHead(404).end(); }
  else response.setHeader('content-type', 'text/html').end(`<!doctype html><meta charset=utf-8><body><script type=module src=/${url.slice(2)}.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const browser = await openBrowser('chromium'), wrong: string[] = [];
for (const [name, document] of Object.entries({ letter, invoice, report: report() })) {
  file = await write(document);
  for (const [kind, sign] of [['show', 'shown'], ['edit', 'ready']] as const) {
    const page = await browser.newPage(), loaded = new Set<string>();
    page.on('response', (response) => { const { pathname } = new URL(response.url()); if (scripts.has(pathname)) loaded.add(pathname); });
    page.on('pageerror', (error) => { wrong.push(`${name}, ${kind}: ${error.stack}`); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/?${kind}`);
    await page.waitForFunction(`globalThis.${sign}`, undefined, { timeout: 30_000 }).catch((error: Error) => { wrong.push(`${name}, ${kind}: ${error.message}`); });
    await page.close();
    // Of a script that is compressed as a whole each module gets as much as its part of it.
    const parts = new Map<string, number>();
    let all = 0;
    for (const path of loaded) {
      const { inputs, bytes } = outputs.get(path)!, packed = gzipSync(scripts.get(path)!).length;
      all += packed;
      for (const [input, { bytesInOutput }] of Object.entries(inputs)) {
        const part = relative('src', modules ? input : dirname(input));
        parts.set(part, (parts.get(part) ?? 0) + (bytesInOutput / bytes) * packed);
      }
    }
    const most = MOST[kind];
    console.log(`${name}, to ${kind}: ${Math.round(all / 1000)} KB compressed in ${loaded.size} scripts${all > most * 1000 ? `, more than ${most}` : ''}`);
    if (all > most * 1000) wrong.push(`${name}, ${kind}: ${Math.round(all / 1000)} KB`);
    console.log([...parts].toSorted(([, a], [, b]) => b - a).filter(([, size]) => size >= (modules ? 700 : 1000)).map(([part, size]) => `  ${(size / 1000).toFixed(1).padStart(6)}  ${part}`).join('\n'));
    if (why) console.log(`  ${why}: ${chain(`test/first-page/${kind}.ts`, new Set([...loaded].flatMap((path) => Object.keys(outputs.get(path)!.inputs)))) ?? 'is not there'}`);
  }
}
await browser.close();
server.close();
console.log(wrong.length ? `Wrong:\n${wrong.join('\n')}` : 'All as small as they should be');
process.exitCode = wrong.length ? 1 : 0;

// The shortest way of imports to a part, through what has been loaded.
function chain(start: string, there: ReadonlySet<string>): string | undefined {
  const from = new Map<string, string | undefined>([[start, undefined]]);
  for (const [at] of from) {
    if (at.startsWith(`src/${why}`)) {
      const way: string[] = [];
      for (let step: string | undefined = at; step; step = from.get(step)) way.unshift(step.replace('src/', ''));
      return way.join(' → ');
    }
    for (const { path } of metafile.inputs[at]?.imports ?? []) if (there.has(path) && !from.has(path)) from.set(path, at);
  }
  return undefined;
}
