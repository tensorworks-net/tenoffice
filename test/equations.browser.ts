// Edits equations in a browser with the mouse and the keyboard, in a Word document and on a slide (test/equations/page.ts),
// and says what came of it.
//
//   ./dev node test/equations.browser.ts [--pictures directory] [--browser firefox (or webkit)]
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { isBrowser, openBrowser } from '../tools/browser.ts';

const { values: { pictures, browser: name } } = parseArgs({ options: { pictures: { type: 'string' }, browser: { type: 'string', default: 'chromium' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'equations/page.ts') }, bundle: true, splitting: true, write: false,
  format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><style>body { margin: 0 }</style><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

interface Place { readonly row: readonly number[]; readonly offset: number }
const browser = await openBrowser(name);
let failed = 0;

try {
  if (pictures) await mkdir(pictures, { recursive: true });
  for (const { app, path, first, matrix, empty } of [
    { app: 'word', path: ['body'], first: { offset: 14, fraction: 2 }, matrix: 27, empty: 29 },
    { app: 'slides', path: ['slides', 0, 'shapes', 0, 'text'], first: { offset: 3, fraction: 2 }, matrix: undefined, empty: 5 },
  ]) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1100 } });
    page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.start');
    await page.evaluate(`start('${app}')`);
    const ask = <T>(code: string): Promise<T> => page.evaluate(`app.${code}`) as Promise<T>;
    const point = (offset: number, row: readonly number[], at: number): Promise<[number, number]> => ask(`point(${JSON.stringify(path)}, ${offset}, ${JSON.stringify({ row, offset: at })})`);
    const click = async (offset: number, row: readonly number[], at: number): Promise<void> => page.mouse.click(...await point(offset, row, at));
    const focus = async (): Promise<string> => { const { focus: { row, offset } } = await ask<{ focus: Place }>('selection()'); return `${row.join('.')}:${offset}`; };
    const press = async (...keys: string[]): Promise<void> => { for (const key of keys) await page.keyboard.press(key); };
    const picture = async (what: string): Promise<void> => { if (pictures) await page.locator('canvas').screenshot({ path: join(pictures, `${app}-${what}.png`) }); };
    const check = async (what: string, found: unknown, wanted: unknown): Promise<void> => {
      const isRight = JSON.stringify(found) === JSON.stringify(wanted);
      if (!isRight) failed++;
      console.log(`${isRight ? 'ok   ' : 'WRONG'} ${app}: ${what}${isRight ? '' : `: ${JSON.stringify(found)} instead of ${JSON.stringify(wanted)}`}`);
    };

    await click(first.offset, [0, first.fraction, 1], 1);
    await check('a click into a denominator', await focus(), app === 'word' ? '0.2.1:1' : '0.2.1:1');
    await page.keyboard.type('0');
    await picture('denominator');
    await press('ArrowUp');
    await check('up to the numerator', (await focus()).slice(0, 5), '0.2.0');
    await press('ArrowDown');
    await check('and down again', (await focus()).slice(0, 5), '0.2.1');
    await press('Control+z');

    await click(empty, [0], 0);
    await page.keyboard.type('x=1/2 +\\sqrt(y+1) ');
    await check('typing builds up', await ask('said()'), 'x=1/2+√(y+1)');
    await picture('typed');
    const places: string[] = [];
    for (let i = 0; i < 20; i++) {
      const before = await focus();
      await press('ArrowLeft');
      if (await focus() === before) break;
      places.push(await focus());
    }
    await check('the left arrow goes through all of it', places.at(-1), '0:0');
    console.log(`      ${places.join('  ')}`);
    await press('Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight');
    await picture('selected-with-keys');
    await press('Backspace');
    await check('what is selected goes', await ask('said()'), '+√(y+1)');
    await press('Control+z', 'Control+z');

    await page.mouse.move(...await point(first.offset, [0], 0));
    await page.mouse.down();
    const [toX, toY] = await point(first.offset, [0, first.fraction, 0], 1);
    await page.mouse.move(toX - 20, toY, { steps: 5 });
    await page.mouse.move(toX, toY, { steps: 5 });
    await page.mouse.up();
    await picture('dragged');
    const { anchor, focus: end } = await ask<{ anchor: Place; focus: Place }>('selection()');
    await check('dragging selects', [anchor.row, end.row], [[0], [0, first.fraction, 0]]);

    if (matrix !== undefined) {
      await click(matrix, [0, 2, 0, 0, 0], 1);
      const around = [await focus()];
      for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowUp']) { await press(key); around.push(await focus()); }
      await check('around in a matrix', around, ['0.2.0.0.0:1', '0.2.0.0.1:0', '0.2.0.0.3:0', '0.2.0.0.2:1', '0.2.0.0.2:0', '0.2.0.0.0:0']);
      await page.keyboard.type('7');
      await picture('matrix');
      await ask('track(true)');
      await press('ArrowRight', 'Backspace');
      await page.keyboard.type('q^2 ');
      await picture('tracked');
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} wrong` : 'all right');
process.exitCode = failed ? 1 : 0;
