// Drawings, charts and equations in a Word document in a real browser: what test/slides-input.browser.ts does on a slide, with the same
// tools, on the page in test/input/word.ts. (Letters, lists and input methods are in test/input.browser.ts.)
//
//   ./dev node test/word-input.browser.ts [--browser firefox (or webkit)] [--log] [--pictures directory]
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { equal } from '../src/core/equal.ts';
import { isBrowser, openBrowser } from '../tools/browser.ts';

const { values: { browser: name, log, pictures } } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' }, log: { type: 'boolean', default: false }, pictures: { type: 'string' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'input/word.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  // The first keys in an equation should work while the code that handles them is still on the way.
  if (script) setTimeout(() => { response.setHeader('content-type', 'text/javascript').end(script); }, url.startsWith('/writing-') ? 600 : 0);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
if (pictures) await mkdir(pictures, { recursive: true });

type At = readonly [x: number, y: number];
const browser = await openBrowser(name);
let failed = 0, tried = 0;
try {
  const context = await browser.newContext({ viewport: { width: 700, height: 850 }, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) }), page = await context.newPage();
  const { keyboard, mouse } = page;
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.app');
  const ask = <T>(code: string): Promise<T> => page.evaluate(code.startsWith('[') ? code : `app.${code}`) as Promise<T>;
  const press = async (...keys: readonly string[]): Promise<void> => { for (const key of keys) await keyboard.press(key); };
  const drag = async (first: At, ...others: readonly At[]): Promise<void> => {
    await mouse.move(...first);
    await mouse.down();
    for (const at of others) await mouse.move(...at, { steps: 3 });
    await mouse.up();
  };
  const check = async (what: string, wanted: unknown, code: string): Promise<void> => {
    const is = await ask(code), isRight = equal(is, wanted);
    tried++;
    if (!isRight) failed++;
    if (log || !isRight) console.log(isRight ? 'as it should be' : 'WRONG', what, '\n  wanted', JSON.stringify(wanted), '\n  is    ', JSON.stringify(is));
    if (pictures) await page.screenshot({ path: join(pictures, `${String(tried).padStart(2, '0')}-${what.replace(/\W+/g, '-')}.png`) });
  };

  // ---- the tools ----
  await ask(`open()`);
  await ask('draw()');
  await drag([100, 200], [300, 260]);
  await keyboard.type('in a box', { delay: 5 });
  await check('a text box is drawn and written in', ['TextBox 200 60: in a box'], 'drawings()');
  await press('Escape');
  await check('Escape selects it', true, 'isDrawn()');
  await drag([200, 200], [220, 240]);
  await press('Delete');
  await check('and Delete takes it away', [], 'drawings()');

  await ask('pointByPoint()');
  for (const [x, y] of [[100, 200], [300, 200], [300, 300]] as const) await mouse.click(x, y);
  await mouse.move(150, 320);
  await check('from click to click one sees where the next line goes', true, 'dragged()');
  await press('Enter');
  await check('and Enter ends it', [['Freeform 200 100'], true], '[app.drawings(), app.isDrawn()]');
  await press('Delete');

  await ask('pen()');
  await drag([100, 200], [150, 230], [200, 200]);
  await drag([250, 200], [300, 240]);
  await check('a pen writes line by line, and keeps the text selected', [['Ink 100 30', 'Ink 50 40'], false], '[app.drawings().sort(), app.isDrawn()]');
  await ask('eraser()');
  await drag([275, 190], [275, 250]);
  await check('an eraser takes one away', ['Ink 100 30'], 'drawings()');
  await press('Escape', 'Control+z', 'Control+z', 'Control+z');
  await check('and each was a step', [], 'drawings()');

  await ask(`open('box')`);
  await mouse.click(160, 152);
  await ask('points()');
  await drag([100, 150], [80, 130]);
  await check('the corner of a rectangle is dragged as a point', [true], 'isCustom()');
  await press('Escape', 'Escape');

  // ---- a chart ----
  await ask(`open('chart')`);
  await mouse.click(105, 155);
  await page.waitForTimeout(300);          // its parts are loaded
  await mouse.click(250, 166);
  await check('the title of a chart is chosen', { element: 'title' }, 'part()');
  await mouse.click(250, 166);
  await press('Home');
  await keyboard.type('Our ');
  await check('and written in with the next click', [['Our Sales', 'bottom']], 'charts()');
  await press('Escape');
  await ask('legendOnTop()');
  await check('a button is for the chart that is selected', [['Our Sales', 'top']], 'charts()');
  await press('Delete');
  await check('Delete takes the part away, not the chart', [[null, 'top']], 'charts()');

  // ---- equations ----
  await ask('open()');
  await press('Control+End');
  await keyboard.type(' ');
  await press('Alt+=');
  await keyboard.type('a/2 +b');
  await press('ArrowRight');
  await keyboard.type(' ends');
  await page.waitForFunction(`app.words().endsWith(' ends')`, undefined, { timeout: 5000 }).catch(() => {});
  await check('an equation is written in at once, and left at its end', 'some text\nand more below a/2+b ends', 'words()');
  await press('Control+a', 'Control+c', 'End', 'Control+v');
  await keyboard.type('!');
  await page.waitForFunction(`app.words().endsWith('!')`, undefined, { timeout: 5000 }).catch(() => {});
  await check('what is typed right after pasting comes after it', 'some text\nand more below a/2+b endssome text\nand more below a/2+b ends!', 'words()');

  // ---- a page of the web ----
  await ask('open()');
  await press('Control+End');
  await ask(`paste({ 'text/html': '<p>a boat</p><p><img src="https://x.org/boat.gif?a=1&amp;b=2" width="60" height="40"></p>' })`);
  await keyboard.type('!');
  await page.waitForFunction(`app.words().endsWith('!')`, undefined, { timeout: 5000 }).catch(() => {});
  await check('a picture that it only has the address of is fetched, and what is typed waits for it', ['https://x.org/boat.gif?a=1&b=2'], 'asked()');
  await check('typing continues after the pasted text and picture', 'some text\nand more belowa boat\n!', 'words()');
  await check('and is in the document', ['Picture 45 30'], `drawings().map((drawing) => drawing.replace(/^\\w+/, 'Picture'))`);
} finally {
  await browser.close();
  server.close();
}
console.log(`${name}: ${tried} tried, ${failed} wrong`);
process.exitCode = failed ? 1 : 0;
