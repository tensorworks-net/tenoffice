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
import { fingersOn } from './fingers.ts';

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
  const context = await browser.newContext({ viewport: { width: 1500, height: 700 }, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) }), first = await context.newPage(), { keyboard, mouse } = first, address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  let page = first;
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(address);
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
  // Into its heading first: further down lies what has been pasted, and where depends on the browser's letters.
  const intoText = async (): Promise<void> => { const { x, y, width } = (await page.locator('#word canvas').first().boundingBox())!; await mouse.click(x + width / 2, y + 152); await press('Control+End'); };
  const ontoSlide = async (): Promise<void> => { const { x, y } = (await page.locator('#slide canvas').first().boundingBox())!; await mouse.click(x + 3, y + 3); };

  // ---- form controls ----
  await click(280, 129);
  await check('a click ticks a box', 'linked()', /^\[true,null\]$/);
  await mouse.move(...await ask<[number, number]>('place(259, 150)'));
  await mouse.down();
  await page.waitForTimeout(900);
  await mouse.up();
  const [, held] = await ask<[boolean, number]>('linked()');
  await check('an arrow that is held goes on', 'linked()', /^\[true,1[2-9]\]$|^\[true,[2-9]\d\]$/);
  await page.waitForTimeout(200);
  await check('until it is let go of', 'linked()', new RegExp(`^\\[true,${held}\\]$`));
  await press('Control+z', 'Control+z', 'Control+z');
  await check('and all of it is taken back', 'linked()', /^\[null,null\]$/);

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

  // ---- the parts of a chart ----
  await press('Escape', 'Escape');
  await click(24, 296);
  await page.waitForTimeout(300);          // its parts are loaded
  await click(120, 188);
  await click(120, 188);
  await check('a second click on the title of a chart writes in it', 'selected()', /chart.*title.*text.*offset/);
  await press('Control+a');
  await keyboard.type('Sold', { delay: 5 });
  await check('which is another then', 'titles()', /"Sold"/);
  await press('Escape', 'Delete');
  await check('it is taken away, and the chart is there', 'drawings.sheet()', /chart 200x120/);
  await check('and has none', 'titles()', /^\[""\]$/);

  // ---- fingers ----
  const touching = await browser.newContext({ viewport: { width: 1500, height: 700 }, hasTouch: true });
  page = await touching.newPage();
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(address);
  await page.waitForFunction('globalThis.app');
  await page.waitForTimeout(500);
  if (name !== 'chromium' && !await page.evaluate(`typeof TouchEvent === 'function' && typeof Touch === 'function'`)) console.log(`${name} has no fingers here`);
  else {
    const fingers = await fingersOn(page, name), at = (x: number, y: number): Promise<[number, number]> => ask(`place(${x}, ${y})`);
    await fingers.tap(await at(10, 5));
    await check('a tap selects a cell', 'selected()', /ranges.*:.*"A1/);
    await check('and no keyboard opens', 'keyboard()', /none/);
    const [column, row] = await ask<[number, number]>('cell()');
    await fingers.drag([await at(column, row)], [await at(column * 2.5, row * 3.5)]);
    await check('which a knob makes more', 'selected()', /A1:[CD]4/);
    await fingers.tap(await at(10, 5));
    await fingers.tap(await at(10, 5));
    await check('two taps write in it, with a keyboard', 'keyboard()', /text/);
    await fingers.tap(await at(65, 140));
    await fingers.drag([await at(65, 140)], [await at(95, 160)]);
    await check('a shape goes along once it is selected', 'places()', /^\["50 140"/);
    await fingers.tap(await at(280, 129));
    await check('a tap ticks a box', 'linked()', /^\[true/);
    await fingers.tap(await at(95, 160));
    await fingers.drag([await at(75, 160), await at(115, 160)], [await at(55, 160), await at(135, 160)]);
    await check('and is sized by two fingers', 'drawings.sheet()', /roundRect 1[678]\d?x[78]\d: in a shape/);
    if (name === 'chromium') {
      await fingers.drag([await at(250, 250)], [await at(250, 60)]);
      await page.waitForTimeout(300);
      await check('all else scrolls', 'scrolled()', /true/);
    }
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`${tried - failed} of ${tried} are as they should be in ${name}`);
process.exitCode = failed ? 1 : 0;
