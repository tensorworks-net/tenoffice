// The interfaces of `ui` in a real browser: opened, worked with by the pointer and the keys as somebody would, and looked at by what
// the document is then.
//
//   ./dev light node test/ui.browser.ts [word sheets slides visio office] [--browser firefox (or webkit)] [--log] [--pictures directory]
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { Page } from 'playwright';
import { equal } from '../src/core/equal.ts';
import { isBrowser, openBrowser } from '../tools/browser.ts';

const KINDS = ['word', 'sheets', 'slides', 'visio', 'office'] as const; // the last is `examples/office`, which has all of them
const EXAMPLE = join(import.meta.dirname, '../examples/office');
export interface Trying {
  readonly page: Page;
  readonly browser: string;
  readonly ask: <T>(code: string) => Promise<T>; // code that has `app` and `ui`
  readonly check: (what: string, wanted: unknown, code: string) => Promise<void>;
  readonly act: (control: string) => Promise<void>; // what a control does, without looking for its button
  readonly press: (...keys: readonly string[]) => Promise<void>;
  readonly settle: () => Promise<void>;    // until the toolbars say how things are
}

const { values: { browser: name, log, pictures }, positionals } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' }, log: { type: 'boolean', default: false }, pictures: { type: 'string' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
if (pictures) await mkdir(pictures, { recursive: true });
const kinds = positionals.length ? KINDS.filter((kind) => positionals.includes(kind)) : KINDS;
const { outputFiles } = await build({
  entryPoints: Object.fromEntries(kinds.map((kind) => (kind === 'office' ? ['page', join(EXAMPLE, 'page.ts')] : [kind, join(import.meta.dirname, 'ui', `${kind}.ts`)]))), bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const example = await readFile(join(EXAMPLE, 'index.html'));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else if (url === '/office') response.setHeader('content-type', 'text/html').end(example);
  // An application may keep an interface in a frame that can neither submit forms, open windows nor ask. All of it has to work there.
  else response.setHeader('content-type', 'text/html').setHeader('content-security-policy', 'sandbox allow-scripts allow-same-origin allow-downloads').end(`<!doctype html><meta charset=utf-8><body><script type=module src=${url}.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const browser = await openBrowser(name, name === 'firefox' ? {} : { ignoreDefaultArgs: ['--hide-scrollbars'] }); // they are dragged
let failed = 0, tried = 0;
try {
  for (const kind of kinds) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) }), page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${kind}`);
    await page.waitForFunction(kind === 'office' ? 'document.querySelector(".to-top button")' : 'globalThis.app?.ui');
    const ask = <T>(code: string): Promise<T> => page.evaluate(`(async () => { const { app } = globalThis, ui = app?.ui; return (${code}); })()`);
    const settle = async (): Promise<void> => { await page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))'); };
    const trying: Trying = {
      page, browser: name, ask, settle,
      async check(what, wanted, code) {
        await settle();
        let is = await ask(code);
        for (let again = 0; again < 20 && !equal(is, wanted); again++) { await page.waitForTimeout(50); is = await ask(code); } // what is loaded first, and does it then
        const isRight = equal(is, wanted);
        tried++;
        if (!isRight) failed++;
        if (log || !isRight) console.log(isRight ? 'as it should be' : 'WRONG', `${kind}: ${what}`, '\n  wanted', JSON.stringify(wanted), '\n  is    ', JSON.stringify(is));
        if (pictures) await page.screenshot({ path: join(pictures, `${kind}-${String(tried).padStart(2, '0')}-${what.replace(/\W+/g, '-')}.png`) });
      },
      async act(control) { await ask(`ui.shell.act('${control}')`); await settle(); },
      async press(...keys) { for (const key of keys) await page.keyboard.press(key); },
    };
    try { await ((await import(`./ui/${kind}.steps.ts`)) as { default: (trying: Trying) => Promise<void> }).default(trying); } catch (error) {
      failed++;
      console.log(`${kind}: ENDED before it was done:`, error);
      if (pictures) await page.screenshot({ path: join(pictures, `${kind}-ended.png`) });
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} of ${tried} are wrong` : `${tried} in ${name}, all as they should be`);
process.exitCode = failed || !tried ? 1 : 0;
