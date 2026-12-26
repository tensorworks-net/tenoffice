// How long it takes from a key to the picture in a large sheet, in the view of examples/together:
//
//   ./dev light node test/sheets-typing.browser.ts [part of a case's name] [--browser firefox (or webkit)] [--profile part of a step's name]
//
// The time is that of the clock, from when the browser got the key until what it did is painted, and that of the processor, of all
// that the page does for a key (Chromium only). What such a key leaves to do for later, as calculating, is not in the first.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { CDPSession } from 'playwright';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import type { SheetCase } from './typing/sheet-page.ts';

const { values: { browser: name, profile: wantedProfile }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' }, profile: { type: 'string' } },
});
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);

const CASES: Readonly<Record<string, SheetCase>> = {
  small: { rows: 100, at: 'B5' },
  'a million cells': { rows: 100_000, at: 'B5' },
  'a million cells, two people': { rows: 100_000, at: 'B5', another: true },
};
// Keys as Playwright calls them, or the wheel. What is one step for the one who works is one time.
const ONLY = process.env['STEPS'];             // a part of the names of those to do
const STEPS: readonly (readonly [name: string, times: number, keys: readonly string[]])[] = [
  ['typing a number and Enter', 15, ['Digit4', 'Digit2', 'Enter']],
  ['writing a formula', 5, ['=', 'A', '7', '*', '2', 'Enter']],
  ['arrows', 20, ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']],
  ['a page down', 20, ['PageDown']],
  ['scrolling by the wheel', 30, ['wheel']],
  ['bold', 6, ['Control+b']],
  ['selecting a column of data', 3, ['Control+Home', 'Control+Shift+ArrowDown']],
  ['filling it', 2, ['Control+d']],
  ['taking that back', 2, ['Control+z']],
  ['inserting a row at the top', 4, ['Control+Home', 'Shift+Space', 'Control+Shift+Equal']],
  ['taking that back again', 4, ['Control+z']],
];

const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'typing/sheet-page.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023',
  outdir: '/', sourcemap: false, conditions: ['source'],
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const STYLE = 'body { margin: 0; height: 100vh; display: grid; grid-template-rows: 1fr auto } .window { overflow: auto; min-height: 0 } .all { position: relative } ' +
  '.seen { position: sticky; top: 0; left: 0; width: fit-content } .seen canvas { display: block } .cell, .marks { position: absolute }';
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end(`<!doctype html><meta charset=utf-8><style>${STYLE}</style><body><script type=module src=/app.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const share = (times: readonly number[], part: number): string => (times.toSorted((a, b) => a - b)[Math.min(times.length - 1, Math.floor(times.length * part))] ?? 0).toFixed(0).padStart(5);
const browser = await openBrowser(name);
try {
  for (const [label, given] of Object.entries(CASES)) {
    if (!label.includes(wanted)) continue;
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on('pageerror', (error) => { process.exitCode = 1; console.log('error in the page:', error.stack ?? error.message); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.app');
    const { made, shown } = await page.evaluate(`app.open(${JSON.stringify(given)})`) as { made: number; shown: number };
    console.log(`\n${label}, ${name}: ${shown} ms to be seen (made in ${made})`);
    console.log(`${''.padEnd(32)}clock: median    95%   most   processor: median   most`);
    const devtools = name === 'chromium' ? await page.context().newCDPSession(page) : undefined;
    await devtools?.send('Performance.enable', { timeDomain: 'threadTicks' });
    const busy = async (): Promise<number> => ((await devtools?.send('Performance.getMetrics'))?.metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? 0) * 1000;
    // Until the page has nothing to do.
    const rest = async (): Promise<void> => {
      for (let before = await busy(), now = -1; now < 0 || now - before > 3; ) { before = now < 0 ? before : now; await page.waitForTimeout(given.another ? 60 : 80); now = await busy(); if (given.another) break; }
      if (!devtools) await page.waitForTimeout(400);
    };
    await page.waitForTimeout(1000);
    for (const [step, count, keys] of STEPS) {
      if (ONLY && !new RegExp(ONLY).test(step)) continue;
      const clock: number[] = [], processor: number[] = [], isProfiled = wantedProfile !== undefined && step.includes(wantedProfile) && devtools;
      if (isProfiled) await startProfile(devtools);
      for (let i = 0; i < count; i++) for (const [k, key] of keys.entries()) {
        const before = await busy(), known = await page.evaluate('app.times.length') as number;
        if (key === 'wheel') { if (!i) await page.mouse.move(600, 400); await page.mouse.wheel(0, 400); } else await page.keyboard.press(key);
        await page.waitForFunction(`app.times.length > ${known}`, undefined, { timeout: 60_000 });
        await rest();
        // Keys that only get ready for the last one of a step with several are not what it is about, but for typing.
        if (k < keys.length - 1 && key.includes('+') || (step.includes('row') && k < keys.length - 1)) continue;
        clock.push(await page.evaluate(`app.times.slice(${known}).at(-1)`) as number);
        processor.push(await busy() - before);
      }
      console.log(`${step.padEnd(32)}${share(clock, 0.5).padStart(13)}  ${share(clock, 0.95)}  ${share(clock, 1)}${devtools ? `${share(processor, 0.5).padStart(20)}  ${share(processor, 1)}` : ''}`);
      if (isProfiled) await stopProfile(devtools);
    }
    if (!ONLY || 'past the edge'.includes(ONLY)) {
      await page.addStyleTag({ content: 'body { height: calc(100vh - 150px) !important }' }); // so that beyond the sheet there is still some of the page
      await page.keyboard.press('Control+Home');
      await page.waitForTimeout(300);
      const { y, height } = (await page.locator('.window').boundingBox())!;
      await page.mouse.move(200, 100);
      await page.mouse.down();
      const isProfiled = wantedProfile !== undefined && 'past the edge'.includes(wantedProfile) && devtools;
      if (isProfiled) await startProfile(devtools);
      const rows: number[] = [];
      for (const away of [10, 100]) { // pixels below the edge, for a second each
        await page.mouse.move(200, y + height - 2);
        await page.mouse.move(200, y + height + away);
        await page.waitForTimeout(1000);
        rows.push(Number(/:[A-Z]+(\d+)/.exec(await page.evaluate('app.selected()') as string)?.[1]));
      }
      const scrolled = await page.evaluate(`document.querySelector('.window').scrollTop`) as number;
      if (isProfiled) await stopProfile(devtools);
      await page.mouse.up();
      console.log(`selecting past the edge: to row ${rows[0]} in a second near it, and in another further away to row ${rows[1]}, where the sheet has gone ${Math.round(scrolled)} pixels`);
    }
    await page.screenshot({ path: `../tmp/edit/sheet-${name}.png` });
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
  console.log(`\nLoad of the server: ${loadavg().map((load) => load.toFixed(1)).join(', ')} on ${availableParallelism()} processors`);
}

// ---- where the time goes ----

async function startProfile(devtools: CDPSession): Promise<void> {
  await devtools.send('Profiler.enable');
  await devtools.send('Profiler.setSamplingInterval', { interval: 200 });
  await devtools.send('Profiler.start');
}
async function stopProfile(devtools: CDPSession): Promise<void> {
  const { profile } = await devtools.send('Profiler.stop'), own = new Map<string, number>(), nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  for (const [i, id] of (profile.samples ?? []).entries()) {
    const { functionName, lineNumber } = nodes.get(id)!.callFrame, what = `${functionName || '(nameless)'}:${lineNumber + 1}`;
    own.set(what, (own.get(what) ?? 0) + profile.timeDeltas![i]!);
  }
  for (const [what, time] of [...own].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`   ${(time / 1000).toFixed(1).padStart(8)} ms  ${what}`);
}
