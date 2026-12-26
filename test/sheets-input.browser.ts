// Writing in the shapes of a sheet in a real browser, and drawings carried between a sheet, a text and a slide by the clipboard, on the
// page in test/input/sheets.ts.
//
//   ./dev light node test/sheets-input.browser.ts [--browser firefox (or webkit)] [--log] [--pictures directory]
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { isBrowser, openBrowser } from '../tools/browser.ts';

const { values: { browser: name, log, pictures } } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' }, log: { type: 'boolean', default: false }, pictures: { type: 'string' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'input/sheets.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const STYLE = 'body { margin: 0; height: 100vh; display: grid; grid-template-columns: 1fr 1fr 1fr } section { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-width: 0; min-height: 0 } .window { overflow: auto } ' +
  '.all { position: relative; margin: 0 auto } .all.sheet { margin: 0 } .seen { position: sticky; top: 0; left: 0; width: fit-content } .seen canvas { display: block } .page, .cell, .marks { position: absolute } ' +
  '.caret { position: absolute; width: 2px; background: var(--color) }';
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end(`<!doctype html><meta charset=utf-8><style>${STYLE}</style><body><script type=module src=/app.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
if (pictures) await mkdir(pictures, { recursive: true });

const browser = await openBrowser(name);
let failed = 0, tried = 0;
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 700 }, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) }), page = await context.newPage(), { keyboard, mouse } = page;
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.app');
  await page.waitForTimeout(500);
  const ask = <T>(code: string): Promise<T> => page.evaluate(`app.${code}`) as Promise<T>;
  const press = async (...keys: readonly string[]): Promise<void> => { for (const key of keys) await keyboard.press(key); };
  const click = async (x: number, y: number): Promise<void> => mouse.click(...await ask<[number, number]>(`place(${x}, ${y})`));
  // Until it is as it should be: what is pasted has to be read first.
  const check = async (what: string, code: string, wanted: RegExp): Promise<void> => {
    let is = '';
    for (let i = 0; i < 30 && !wanted.test(is); i++) {
      if (i) await page.waitForTimeout(100);
      is = JSON.stringify(await ask(code));
    }
    tried++;
    if (!wanted.test(is)) failed++;
    if (log || !wanted.test(is)) console.log(wanted.test(is) ? 'as it should be' : 'WRONG', what, '\n  wanted', wanted.source, '\n  is    ', is);
    if (pictures) await page.screenshot({ path: join(pictures, `${String(tried).padStart(2, '0')}-${what.replace(/\W+/g, '-')}.png`) });
  };
  const intoText = async (): Promise<void> => { const { x, y, width } = (await page.locator('#word canvas').first().boundingBox())!; await mouse.click(x + width / 2, y + 260); await press('Control+End'); };
  const ontoSlide = async (): Promise<void> => { const { x, y } = (await page.locator('#slide canvas').first().boundingBox())!; await mouse.click(x + 3, y + 3); };

  // ---- writing ----
  await click(180, 140);
  await keyboard.type('Hello', { delay: 5 });
  await check('a text box is written in', 'drawings.sheet()', /"rect 100x\d+: Hello"/);
  await press('Enter');
  await keyboard.type('there');
  await press('Shift+Home', 'Control+b');
  await check('its box has grown, and the letters are selected', 'selected()', /"anchor.*offset.*:11.*"focus.*:6/);
  await press('Escape', 'Escape');
  await check('two times Escape goes back to the cells', 'selected()', /ranges/);
  await click(65, 140);
  await keyboard.type('!');
  await check('typing goes into the selected shape', 'drawings.sheet()', /roundRect 90x40: in a shape!/);
  await press('Control+z');
  await check('and is taken back', 'drawings.sheet()', /roundRect 90x40: in a shape"/);

  // ---- from the sheet ----
  await press('Escape', 'Escape');
  await click(25, 158);
  await press('Control+c');
  await intoText();
  await press('Control+v');
  await check('a shape of the sheet in the text', 'drawings.word()', /roundRect 90x40: in a shape/);
  await ontoSlide();
  await press('Control+v');
  await check('and on the slide', 'drawings.slide()', /roundRect 90x40: in a shape/);
  await click(30, 290);
  await press('Control+c');
  await ontoSlide();
  await press('Control+v');
  await check('a chart of the sheet on the slide', 'drawings.slide()', /chart 200x120/);
  await intoText();
  await press('Control+v');
  await check('and in the text', 'drawings.word()', /chart 200x120/);

  // ---- to the sheet ----
  await ontoSlide();
  await press('Tab', 'Control+c');         // the title
  await click(300, 20);
  await press('Control+v');
  await check('the title of the slide on the sheet', 'drawings.sheet()', /: Two people, one slide/);
  await click(160, 135);
  await press('Control+a', 'Control+c');
  await intoText();
  await press('Control+v');
  await check('letters of a text box in the text', 'text()', /Hello\\nthere/);
} finally {
  await browser.close();
  server.close();
}
console.log(`${tried - failed} of ${tried} are as they should be in ${name}`);
process.exitCode = failed ? 1 : 0;
