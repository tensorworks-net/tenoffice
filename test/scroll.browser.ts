// How a sheet scrolls in Chromium, painted as examples/together paints it: how long every frame takes, when the first screen is there,
// and the jump to the end. Every frame is measured several times and the quickest counts, for the server has other things to do.
//
//   ./dev node test/scroll.browser.ts                            sheets made here: plain ones and a million rows
//   ./dev node test/scroll.browser.ts <files, or paths in the corpus> [--zoom 0.5,1,2] [--frozen] [--phone] [--runs 3] [--picture directory]
//                                                              [--profile down]    which functions take the time of scrolling so, or of the first screen (open)
//                                                              [--each]            every frame, all of it and its script
//                                                              [--rtl]             from right to left
//                                                              [--plain]           without a picture of every tile, for comparison
//
// Frames come as fast as they are painted (Chromium does not wait for the screen), so what is measured is what each of them
// costs: script, drawing and putting it on the screen; `processor` is what all processes have worked for it. There is no graphics processor on the server; with one it is quicker.
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { basename, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';
import { createWorkbook, write } from '../src/sheets/index.ts';
import { launchOptions } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import type * as app from './app/scroll.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  zoom: { type: 'string', default: '1' }, frozen: { type: 'boolean' }, plain: { type: 'boolean' }, rtl: { type: 'boolean' }, phone: { type: 'boolean' }, runs: { type: 'string', default: '3' }, frames: { type: 'string', default: '60' }, picture: { type: 'string' }, profile: { type: 'string' }, each: { type: 'boolean' }, rows: { type: 'string', default: '1048576' },
} });
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'app/scroll.ts') }, bundle: true, splitting: true, minify: !values.profile, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const files = new Map<string, Uint8Array>(outputFiles.map(({ path, contents }) => [path, contents]));
const STYLE = 'body { margin: 0; overflow: hidden } body > div { width: 100vw; height: 100vh; overflow: auto } div > div { position: relative } canvas { position: sticky; top: 0; left: 0; right: 0; display: block }';
const server = createServer(({ url = '/' }, response) => {
  const file = files.get(url);
  response.setHeader('content-type', url.endsWith('.js') ? 'text/javascript' : file ? 'application/octet-stream' : 'text/html');
  response.end(file ?? `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><style>${STYLE}</style><body><script type=module src=/app.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

declare global { var Scrolled: typeof app.Scrolled; var sheet: app.Scrolled; }
const options = launchOptions('chromium'), browser = await chromium.launch({ ...options, args: [...options.args ?? [], '--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const screen = values.phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 } : { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 };
const view = { ...(values.frozen && { frozenRows: 2, frozenColumns: 1 }), ...(values.rtl && { rtl: true }) };

// Milliseconds that all processes of the browser have worked: what there would be to wait for at most if nothing else ran here.
const system = await browser.newBrowserCDPSession(), worked = async (): Promise<number> => (await system.send('SystemInfo.getProcessInfo')).processInfo.reduce((sum, { cpuTime }) => sum + cpuTime * 1000, 0);

// The ways of scrolling, in pixels a frame: as a wheel does, as fast as a finger can throw it, sideways, and as when the bar is
// dragged, where nothing of one frame is in the next.
const WAYS = { down: [0, 60], fast: [0, 240], across: [40, 0], drag: [0, 900] } as const;
interface Run { readonly processor: Readonly<Record<string, number>>; readonly opened: app.Opened; readonly ways: Readonly<Record<keyof typeof WAYS, readonly app.Frame[]>>; readonly end: number }

async function run(name: string, zoom: number, isLast: boolean): Promise<Run> {
  const page = await browser.newPage(screen);
  page.on('pageerror', (error) => { console.log(`WRONG: error in the page: ${error.stack ?? error.message}`); process.exitCode = 1; });
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.Scrolled');
    const watched = isLast ? await profiled(page) : async <T>(_: string, run: () => Promise<T>): Promise<T> => run();
    const opened = await watched('open', () => page.evaluate(async (given) => {
      globalThis.sheet = new Scrolled();
      return sheet.open(new Uint8Array(await (await fetch('/book')).arrayBuffer()), given);
    }, { zoom, view, ...(values.plain && { isPlain: true }) }));
    const ways = {} as Record<keyof typeof WAYS, readonly app.Frame[]>, processor: Record<string, number> = {};
    for (const [way, [x, y]] of Object.entries(WAYS)) {
      const before = await worked();
      ways[way as keyof typeof WAYS] = await watched(way, () => page.evaluate(([frames, x, y]) => sheet.scroll(frames, x, y), [Number(values.frames), x, y] as const));
      processor[way] = (await worked() - before) / Number(values.frames);
      if (isLast) await picture(page, `${name}-${zoom}-${way}`);
    }
    const end = await page.evaluate(() => sheet.jump('end'));
    if (isLast) await picture(page, `${name}-${zoom}-end`);
    return { opened, ways, processor, end };
  } finally {
    await page.close();
  }
}

// Runs something, and tells the functions that took the most time in it if that is what was asked for.
async function profiled(page: Page): Promise<<T>(name: string, run: () => Promise<T>) => Promise<T>> {
  const client = await page.context().newCDPSession(page);
  return async (name, run) => {
    if (name !== values.profile) return run();
    await client.send('Profiler.enable');
    await client.send('Profiler.setSamplingInterval', { interval: 100 });
    await client.send('Profiler.start');
    const result = await run(), { profile: { nodes, samples = [], timeDeltas = [] } } = await client.send('Profiler.stop'), own = new Map<number, number>(), all = new Map(nodes.map((node) => [node.id, node]));
    samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + (timeDeltas[i] ?? 0) / 1000));
    // Of each function, what it took itself and with all that it called.
    const sums = new Map<string, { self: number; whole: number }>();
    const visit = (id: number, above: ReadonlySet<string>): number => {
      const { callFrame: { functionName, lineNumber }, children = [] } = all.get(id)!, key = `${functionName || '(no name)'}:${lineNumber}`, self = own.get(id) ?? 0;
      const whole = children.reduce((sum, child) => sum + visit(child, new Set([...above, key])), self), sum = sums.get(key) ?? { self: 0, whole: 0 };
      sums.set(key, { self: sum.self + self, whole: sum.whole + (above.has(key) ? 0 : whole) });
      return whole;
    };
    visit(nodes[0]!.id, new Set());
    for (const by of ['self', 'whole'] as const) {
      console.log(`${name}, ${by === 'self' ? 'itself' : 'with all that it calls'}:`);
      for (const [key, sum] of [...sums].sort(([, a], [, b]) => b[by] - a[by]).slice(0, 25)) console.log(`${sum[by].toFixed(0).padStart(7)} ms  ${key}`);
    }
    return result;
  };
}

async function picture(page: Page, name: string): Promise<void> {
  if (!values.picture) return;
  await mkdir(values.picture, { recursive: true });
  await page.screenshot({ path: join(values.picture, `${name.replace(/[^-\w.]+/g, '_')}.png`) });
}

const median = (numbers: readonly number[]): number => numbers.toSorted((a, b) => a - b)[Math.floor((numbers.length - 1) / 2)] ?? 0;
const FRAME = 1000 / 60;

async function measure(name: string, file: Uint8Array): Promise<void> {
  files.set('/book', file);
  for (const zoom of values.zoom.split(',').map(Number)) {
    const runs: Run[] = [];
    for (let i = 1; i <= Number(values.runs); i++) runs.push(await run(name, zoom, i === Number(values.runs)));
    const least = (of: (run: Run) => number): string => Math.min(...runs.map(of)).toFixed(0), { opened: { rows, columns } } = runs[0]!;
    const ways = Object.keys(WAYS).map((way) => {
      const each = runs.map(({ ways }) => ways[way as keyof typeof WAYS]), best = each[0]!.map((_, i) => Math.min(...each.map((frames) => frames[i]!.whole))), script = each[0]!.map((_, i) => Math.min(...each.map((frames) => frames[i]!.script)));
      if (values.each) console.log(`${way}: ${best.map((time, i) => `${time.toFixed(0)}/${script[i]!.toFixed(0)}`).join(' ')}`);
      return `${way} ${median(best).toFixed(1)} (script ${median(script).toFixed(1)}, processor ${least(({ processor }) => processor[way]!)}), at most ${Math.max(...best).toFixed(0)}, ${best.filter((time) => time > FRAME).length} over`;
    });
    console.log(`${name.slice(0, 40).padEnd(40)} ${`${rows} × ${columns}`.padEnd(13)} ${`${zoom * 100} %`.padEnd(6)} read ${least(({ opened }) => opened.read)}, prepared ${least(({ opened }) => opened.prepare)}, first screen ${least(({ opened }) => opened.first)}; ${ways.join('; ')}; end ${least(({ end }) => end)}`);
  }
}

// Numbers, names, dates and formulas, some of them formatted.
async function made(rows: number): Promise<Uint8Array> {
  const book = createWorkbook({ sheets: [{ name: 'Data', rows: Array.from({ length: rows }, (_, i) => [i + 1, `Name ${i % 997}`, i * 1.25, i % 3 === 0, new Date(Date.UTC(2020, 0, 1 + (i % 2000))), `Group ${i % 13}`]) }] });
  return write(book);
}

try {
  if (!positionals.length) for (const rows of [2000, Number(values.rows)]) await measure(`made here`, await made(rows));
  for (const one of positionals) {
    const path = isAbsolute(one) ? one : join(LAB, 'corpus', one);
    try { await measure(basename(path), await readFile(path)); } catch (error) { console.log(`WRONG: ${one}: ${String(error).slice(0, 300)}`); process.exitCode = 1; }
  }
} finally {
  await browser.close();
  server.close();
}
