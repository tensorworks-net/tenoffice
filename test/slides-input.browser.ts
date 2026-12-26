// Working on slides in a real browser: the pointer, keys, the clipboard and the list of the slides, on the page in test/input/slides.ts.
//
//   ./dev node test/slides-input.browser.ts [--browser firefox (or webkit)] [--log] [--pictures directory]
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { equal } from '../src/core/equal.ts';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { fingersOn } from './fingers.ts';

const { values: { browser: name, log, pictures } } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' }, log: { type: 'boolean', default: false }, pictures: { type: 'string' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'input/slides.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  // What writes in equations comes late, as over a slow network.
  if (script) setTimeout(() => { response.setHeader('content-type', 'text/javascript').end(script); }, url.startsWith('/writing-') ? 600 : 0);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
if (pictures) await mkdir(pictures, { recursive: true });

const browser = await openBrowser(name);
let failed = 0, tried = 0;
try {
  const context = await browser.newContext({ viewport: { width: 900, height: 480 }, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) });
  let page = await context.newPage();
  const { keyboard, mouse } = page;
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await page.goto(address);
  await page.waitForFunction('globalThis.app');
  const ask = <T>(code: string): Promise<T> => page.evaluate(code.startsWith('[') ? code : `app.${code}`) as Promise<T>;
  const press = async (...keys: readonly string[]): Promise<void> => { for (const key of keys) await keyboard.press(key); };
  const at = (x: number, y: number): [number, number] => [120 + x * 0.75, y * 0.75]; // from points on the slide
  const drag = async (from: [number, number], to: [number, number], held?: 'Control' | 'Shift' | 'Alt'): Promise<void> => {
    await mouse.move(...from);
    if (held) await keyboard.down(held);
    await mouse.down();
    await mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
    await mouse.move(...to, { steps: 3 });
    await mouse.up();
    if (held) await keyboard.up(held);
  };
  let pictured = 0;
  // Until it is as it should be: what is pasted has to be read first, and what is wanted for the first time loaded.
  const check = async (what: string, wanted: unknown, code: string): Promise<void> => {
    let is = await ask(code);
    for (let i = 0; i < 30 && !equal(is, wanted); i++) { await page.waitForTimeout(100); is = await ask(code); }
    tried++;
    if (!equal(is, wanted)) failed++;
    if (log || !equal(is, wanted)) console.log(equal(is, wanted) ? 'as it should be' : 'WRONG', what, '\n  wanted', JSON.stringify(wanted), '\n  is    ', JSON.stringify(is));
    if (pictures) await page.screenshot({ path: join(pictures, `${String(pictured++).padStart(2, '0')}-${what.replace(/\W+/g, '-')}.png`) });
  };

  // ---- text ----
  await ask(`open('blank')`);
  await ask('draw()');
  await drag(at(100, 100), at(400, 160));
  await keyboard.type('Hello slide', { delay: 5 });
  await check('a text box is drawn and written in', 'text 0 11', 'selected()');
  await press('Shift+Control+ArrowLeft');
  await ask('bold()');
  await ask('focus()');
  await keyboard.type('world');
  await check('a word is replaced', 'Hello world', `shapes()[0].split(': ')[1]`);
  await press('Escape', 'ArrowRight');
  await check('Escape selects the shape, and an arrow moves it', 'drawings 0', 'selected()');
  await press('Control+z', 'Control+z');
  await check('undo is a step for each', 'Hello slide', `shapes()[0].split(': ')[1]`);
  await page.mouse.dblclick(...at(135, 115));
  await check('a double click takes a word', 'text 0 0-6', 'selected()');

  await drag(at(120, 115), at(215, 115));
  await check('and is dragged behind the other', 'slide Hello', `shapes()[0].split(': ')[1]`);

  // ---- what is typed while something else is still being loaded or read ----
  const write = async (): Promise<void> => {
    await page.goto(address);
    await page.waitForFunction('globalThis.app');
    await ask(`open('blank')`);
    await ask('draw()');
    await drag(at(100, 100), at(400, 160));
    await press('Alt+=');
    await keyboard.type('a/2 +b');
    await press('ArrowRight');
    await keyboard.type(' is it');
  };
  await write();
  await check('an equation is begun, and written in at once', 'a/2+b is it', 'words()');
  await press('Control+a', 'Control+c', 'End', 'Control+v');
  await keyboard.type(' too');
  await check('what is typed right after pasting comes after it', 'a/2+b is ita/2+b is it too', 'words()');
  await write();
  await press('Control+a', 'Control+c', 'End', 'Control+v');
  await check('what is copied before anything of it is there is all of it', 'a/2+b is ita/2+b is it', 'words()');
  await write();
  await press('Control+a', 'Control+x', 'Control+v');
  await keyboard.type(' too');
  await check('and so it is with what is cut', 'a/2+b is it too', 'words()');
  await press('Control+a', 'Delete', 'Control+v');
  await check('the clipboard of the browser has it then as well', 'a/2+b is it', 'words()');

  // ---- shapes ----
  await ask(`open('shapes')`);
  await drag(at(200, 150), at(260, 170));
  await check('a shape is dragged', 'shape 160 120 200 100', 'shapes()[0]');
  await drag(at(360, 220), at(400, 240));
  await check('and sized by its corner', 'shape 160 120 240 120', 'shapes()[0]');
  await drag(at(280, 180), at(280, 330), 'Control');
  await check('with Ctrl it is copied', ['shape 160 120 240 120', 'shape 400 100 200 40: one two three', 'table 100 300 300 80', 'shape 160 270 240 120'], 'shapes()');
  await press('Delete');
  await ask('red()');
  await mouse.move(...at(280, 180));
  await mouse.down();
  await mouse.move(...at(300, 220), { steps: 4 });
  await check('while it is dragged the presentation stays', true, 'dragged()');
  await press('Escape');
  await mouse.up();
  await check('and Escape puts it back', 'shape 160 120 240 120', 'shapes()[0]');
  await drag(at(60, 60), at(660, 260));
  await check('a frame drawn around them selects them', 'drawings 0 1', 'selected()');
  await press('Control+g');
  await check('Ctrl+G makes a group', 'drawings 0', 'selected()');
  await press('Control+Shift+G', 'Tab');
  await check('Tab goes from one to the next', true, `selected().startsWith('drawings ')`);

  await ask(`open('blank')`);
  await ask('scribble()');
  await mouse.move(...at(300, 200));
  await mouse.down();
  for (let i = 0; i <= 60; i++) await mouse.move(...at(200 + 100 * Math.cos(i / 9.55), 200 + 60 * Math.sin(i / 9.55)));
  await mouse.up();
  await check('a ring drawn by hand', 'shape 100 140 200 120', `shapes()[0].replace(/\\d+/g, (value) => Math.round(value / 5) * 5)`);

  await ask(`open('blank')`);
  await ask('polygon()');
  for (const point of [at(100, 100), at(300, 100), at(300, 250)]) await mouse.click(...point);
  await mouse.move(...at(150, 300));
  await check('from click to click one sees where the next line goes', true, 'dragged()');
  await mouse.click(...at(100, 250));
  await mouse.click(...at(101, 101));
  await check('and a click on the first point closes it', 'shape 100 100 200 150', `shapes()[0].replace(/\\d+/g, (value) => Math.round(value / 5) * 5)`);

  // ---- a chart ----
  await ask(`open('chart')`);
  await mouse.click(...at(110, 60));
  await ask('loading()');
  await page.waitForTimeout(300);
  await mouse.click(...at(300, 335));
  await check('a part of a chart is chosen', { element: 'legend' }, 'part()');
  await ask('legendOnTop()');
  await check('and a button changes it', 'top', 'legend()');
  await ask('focus()');
  await press('ArrowRight');
  await check('the arrows go to another', true, `part().element !== 'legend'`);
  await press('Escape');
  await check('and Escape leads out', ['drawings 0', null], '[app.selected(), app.part()]');

  await mouse.click(...at(300, 64));
  await check('its title is chosen', { element: 'title' }, 'part()');
  await mouse.click(...at(300, 64));
  await keyboard.press('Home');
  await keyboard.type('Our ');
  await check('and written in with the next click', 'Our Sales', 'title()');
  await press('Control+a');
  await keyboard.type('Costs');
  await press('Escape');
  await check('Escape leads back to it', ['Costs', 'drawings 0', { element: 'title' }], '[app.title(), app.selected(), app.part()]');

  // ---- a table ----
  await ask(`open('shapes')`);
  await mouse.click(...at(150, 320));
  await keyboard.type('a');
  await press('Tab');
  await keyboard.type('b');
  await press('Tab');
  await keyboard.type('c');
  await check('cells are written in', ['a|b', 'c|'], 'cells()');
  await drag(at(150, 320), at(300, 360));
  await check('cells are dragged over', 'cells', 'selected()');
  await press('Control+c');
  await press('Delete');
  await check('and emptied', ['|', '|'], 'cells()');
  await press('Control+v');
  await page.waitForFunction(`app.cells().join() !== '|,|'`, undefined, { timeout: 5000 }).catch(() => {});
  await check('and pasted', ['a|b', 'c|'], 'cells()');
  await check('the arrow over the line between columns', 'col-resize', 'cursor(250, 320)');
  await drag(at(250, 320), at(280, 320));
  await check('which moves', 'table 100 300 300 80', 'shapes()[2]');

  // ---- the clipboard ----
  await ask(`open('shapes')`);
  await mouse.click(...at(120, 120));
  await press('Control+c', 'Control+v');
  await page.waitForFunction('app.shapes().length === 4', undefined, { timeout: 5000 }).catch(() => {});
  await check('a shape is copied and pasted', 4, 'shapes().length');
  await press('Control+x');
  await check('and cut', 3, 'shapes().length');
  await mouse.click(...at(450, 120));
  await press('Control+v');
  await page.waitForFunction('app.shapes().length === 4', undefined, { timeout: 5000 }).catch(() => {});
  await check('while text is written in, a shape goes beside it', 4, 'shapes().length');

  // ---- the list ----
  await ask(`open('slides')`);
  await mouse.click(50, 60);
  await check('a click chooses a slide', 'slides 1', 'selected()');
  await press('Shift+ArrowDown');
  await check('Shift takes the next as well', 'slides 1 2', 'selected()');
  await drag([50, 60], [50, 155]);
  await check('they are dragged behind the last', 'adbc', 'order()');
  await press('Enter');
  await check('Enter adds a slide', 'adbc-', 'order()');
  await press('Delete', 'Control+a', 'Control+c', 'End', 'Control+v');
  await page.waitForFunction('app.order().length === 8', undefined, { timeout: 5000 }).catch(() => {});
  await check('all are copied', 'adbcadbc', 'order()');
  await ask('insertTable()');
  await ask('loading()');
  await check('a button for the slide that is seen', 1, 'shapes().length');
  await check('every step can be taken back', 4, `steps() && app.order().length`);

  // ---- fingers ----
  const touching = await browser.newContext({ viewport: { width: 900, height: 480 }, hasTouch: true });
  page = await touching.newPage();
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(`${address}?tall`);
  await page.waitForFunction('globalThis.app');
  const hasFingers = name === 'chromium' || await page.evaluate(`typeof TouchEvent === 'function' && typeof Touch === 'function'`);
  if (!hasFingers) console.log(`${name} has no fingers here`);
  else {
    const fingers = await fingersOn(page, name), scrolled = '[Math.round(scrollY) > 50, app.selected()]';
    await ask(`open('shapes')`);
    await fingers.tap(at(200, 150));
    await check('a tap takes a shape', 'drawings 0', 'selected()');
    await check('and no keyboard opens', 'none', '[document.activeElement.inputMode].join()');
    await fingers.drag([at(200, 150)], [at(260, 170)]);
    await check('which goes along then', 'shape 160 120 200 100', 'shapes()[0]');
    await fingers.drag([at(210, 170), at(310, 170)], [at(160, 170), at(360, 170)]);
    await check('and is sized by two fingers', 'shape 60 70 400 200', `shapes()[0].replace(/\\d+/g, (value) => Math.round(value / 5) * 5)`);
    await ask(`open('shapes')`);
    await fingers.tap(at(450, 120));
    await check('a tap on text takes its shape', 'drawings 1', 'selected()');
    await fingers.tap(at(450, 120));
    await check('and the next writes in it, with a keyboard', [true, 'text'], `[app.selected().startsWith('text 1 '), document.activeElement.inputMode]`);
    await fingers.down(at(450, 120));
    await page.waitForTimeout(650);
    await fingers.up();
    await check('a finger that is held takes a word, and there is a menu', ['text 1 4-8', ['menu']], '[app.selected(), app.told()]');
    await fingers.drag([at(300, 40), at(400, 40)], [at(250, 40), at(450, 40)]);
    await check('two fingers beside it are for zooming', ['zoom 2.00'], 'told()');
    if (name === 'chromium') {
      await ask(`open('shapes')`);
      await fingers.drag([at(200, 170)], [at(200, 20)]);
      await page.waitForTimeout(300);
      await check('what is not selected scrolls', [true, 'drawings'], scrolled);
    }
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`${name}: ${tried} tried, ${failed} wrong`);
process.exitCode = failed ? 1 : 0;
