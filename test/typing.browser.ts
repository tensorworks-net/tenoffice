// How long it takes from a key to the picture, in long documents, in the view of examples/together:
//
//   ./dev light node test/typing.browser.ts [part of a case's name] [--keys 60] [--profile] [--slow 4] [--browser firefox (or webkit)]
//
// The time is that of the clock, from when the browser got the key until what it did is painted. For the server has other
// things to do as well, there is that of the processor too, of all that the page does for a key (Chromium only). --profile
// says what it goes into.
import { createServer } from 'node:http';
import { loadavg } from 'node:os';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import type { Case } from './typing/page.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  keys: { type: 'string', default: '60' }, profile: { type: 'boolean' }, browser: { type: 'string', default: 'chromium' }, slow: { type: 'string', default: '1' },
} });
const { browser: name } = values, rate = Number(values.slow);
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
if (!Number.isFinite(rate) || rate < 1 || (name !== 'chromium' && rate !== 1)) throw new Error('--slow takes a factor of at least 1, in Chromium only');
if (rate > 1) console.log(`Typing in Chromium with the processor slowed by a factor of ${rate}`);

const LONG = { pages: 1400 }, TABLES = { pages: 105, manyTables: true }; // which come to 1,000 and 100
const CASES: Readonly<Record<string, Case>> = {
  'long, beginning': { ...LONG, in: 'text', share: 0 }, 'long, middle': { ...LONG, in: 'text', share: 0.5 }, 'long, cell': { ...LONG, in: 'cell', share: 0.5 }, 'long, footnote': { ...LONG, in: 'footnote', share: 0.5 },
  'long, tracked': { ...LONG, in: 'text', share: 0.5, tracked: true }, 'long, two people': { ...LONG, in: 'text', share: 0.5, another: true },
  'tables, beginning': { ...TABLES, in: 'text', share: 0 }, 'tables, middle': { ...TABLES, in: 'text', share: 0.5 }, 'tables, cell': { ...TABLES, in: 'cell', share: 0.5 }, 'tables, footnote': { ...TABLES, in: 'footnote', share: 0.5 },
  'tables, cell, tracked': { ...TABLES, in: 'cell', share: 0.5, tracked: true }, 'tables, cell, two people': { ...TABLES, in: 'cell', share: 0.5, another: true },
};

const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'typing/page.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const STYLE = 'body { margin: 0; height: 100vh; display: grid } .window { overflow: auto; background: #eee } .all { position: relative; margin: 0 auto } .page, .marks, .marks i, .caret { position: absolute } .marks { transform-origin: 0 0 } .caret { width: 2px; background: black }';
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end(`<!doctype html><meta charset=utf-8><style>${STYLE}</style><body><script type=module src=/app.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const sorted = (times: readonly number[]) => times.toSorted((a, b) => a - b), share = (times: readonly number[], part: number): string => (sorted(times)[Math.min(times.length - 1, Math.floor(times.length * part))] ?? NaN).toFixed(0).padStart(4);
const browser = await openBrowser(name);
try {
  for (const [label, given] of Object.entries(CASES)) {
    if (!label.includes(wanted)) continue;
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    page.on('pageerror', (error) => { process.exitCode = 1; console.log('error in the page:', error.stack ?? error.message); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.app');
    const about = await page.evaluate(`app.open(${JSON.stringify(given)})`) as { pages: number; page: number };
    const devtools = name === 'chromium' ? await page.context().newCDPSession(page) : undefined, used: number[] = [];
    if (rate > 1) await devtools!.send('Emulation.setCPUThrottlingRate', { rate });
    await devtools?.send('Performance.enable', { timeDomain: 'threadTicks' });
    const busy = async (): Promise<number> => ((await devtools?.send('Performance.getMetrics'))?.metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? 0) * 1000;
    if (values.profile) { await devtools?.send('Profiler.enable'); await devtools?.send('Profiler.setSamplingInterval', { interval: 200 }); await devtools?.send('Profiler.start'); }
    const count = Number(values.keys);
    for (let i = 0; i < count + 10; i++) {
      const before = await busy();
      await page.keyboard.press('the quick brown fox '[i % 20]!.replace(' ', 'Space'));
      await page.waitForTimeout(100);      // hardly anybody types faster, and in the pause the rest is laid out
      used.push(await busy() - before);
    }
    await page.waitForFunction(`app.keys.length === ${count + 10}`);
    const times = (await page.evaluate('app.keys') as number[]).slice(10), processor = used.slice(10); // the first ones, until the code is compiled, are not what people feel
    console.log(`${label.padEnd(26)}${share(times, 0.5)} ms, 95% within ${share(times, 0.95)}, most ${share(times, 1)}; processor ${share(processor, 0.5)}, ${share(processor, 0.95)}   (page ${about.page + 1} of ${about.pages}, load ${loadavg()[0]!.toFixed(0)})`);
    if (values.profile && devtools) {
      const { profile } = await devtools.send('Profiler.stop'), own = new Map<string, number>(), nodes = new Map(profile.nodes.map((node) => [node.id, node]));
      for (const [i, id] of (profile.samples ?? []).entries()) {
        const { functionName, lineNumber } = nodes.get(id)!.callFrame, what = `${functionName || '(nameless)'}:${lineNumber + 1}`;
        own.set(what, (own.get(what) ?? 0) + profile.timeDeltas![i]!);
      }
      for (const [what, time] of [...own].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`   ${(time / 1000 / (count + 10)).toFixed(2).padStart(8)} ms a key  ${what}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
