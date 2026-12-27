// Opens an interface in a browser, does what a file says and takes pictures, to see how it is.
//
//   ./dev light node tools/ui/look.ts word tmp-look.ts --out out/look [--browser firefox] [--width 1280] [--height 800] [--density 2] [--dark]
//
// The file exports `default async ({ page, shot, app }) => { … }`.
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { Page } from 'playwright';
import { isBrowser, openBrowser } from '../browser.ts';

export interface Looking {
  readonly page: Page;
  readonly shot: (name: string) => Promise<void>;
  readonly app: <T>(code: string) => Promise<T>; // code that has `app`
}

const { values: { browser: name, out, width, height, dark, touch, density }, positionals: [kind = 'word', steps] } = parseArgs({
  allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' }, out: { type: 'string', default: 'out/look' }, width: { type: 'string', default: '1280' }, height: { type: 'string', default: '800' }, dark: { type: 'boolean', default: false }, touch: { type: 'boolean', default: false }, density: { type: 'string', default: '1' } },
});
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, '../../test/ui', `${kind}.ts`) }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error', minify: false,
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
await mkdir(out, { recursive: true });
const browser = await openBrowser(name);
try {
  const context = await browser.newContext({ viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: Number(density), colorScheme: dark ? 'dark' : 'light', hasTouch: touch, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) }), page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => { console.log('ERROR in the page:', error.stack ?? error.message); });
  page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) console.log('console:', message.text()); });
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.app?.ui');
  let count = 0;
  const looking: Looking = {
    page,
    async shot(what) { await page.waitForTimeout(120); await page.screenshot({ path: join(out, `${String(++count).padStart(2, '0')}-${what}.png`) }); },
    app: (code) => page.evaluate(`(async () => { const { app } = globalThis; return (${code}); })()`),
  };
  if (steps) await ((await import(pathToFileURL(resolve(steps)).href)) as { default: (looking: Looking) => Promise<void> }).default(looking);
  else await looking.shot(kind);
} finally {
  await browser.close();
  server.close();
}
