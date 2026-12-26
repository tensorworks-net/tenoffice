// How it feels to work on large presentations in a real browser: 300 slides, 2,000 shapes on one, a photo of 20 megapixels, a large table,
// on the page in test/input/slides-speed.ts. For each thing done: how much of a frame it needs (handling the event and drawing), how
// long after the hand it is on the canvas, and how far apart the frames were. The servers have no graphics card, so what the browser needs
// to get all of it onto the screen is more than on a desk.
//
//   ./dev node test/slides-speed.browser.ts [shapes photo table slides] [--browser firefox (or webkit)] [--pictures directory]
//   --profile: also which functions of ours took longest, in Chromium
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { isBrowser, openBrowser } from '../tools/browser.ts';

const { values: { browser: name, pictures, profile }, positionals: wanted } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' }, pictures: { type: 'string' }, profile: { type: 'boolean', default: false } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'input/slides-speed.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
if (pictures) await mkdir(pictures, { recursive: true });

const browser = await openBrowser(name);
try {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 560 } })).newPage(), { keyboard, mouse } = page, LEFT = 200;
  page.on('pageerror', (error) => { process.exitCode = 1; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.app');
  const ask = <T>(code: string): Promise<T> => page.evaluate(`app.${code}`) as Promise<T>;

  type Noted = Readonly<Record<'handled' | 'drawn' | 'late' | 'listed' | 'frames', readonly number[]>>;
  const session = profile ? await page.context().newCDPSession(page) : undefined;
  if (session) { await session.send('Profiler.enable'); await session.send('Profiler.setSamplingInterval', { interval: 200 }); }
  const at = (all: readonly number[], share: number): string => (all.length ? [...all].sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * share))]!.toFixed(1) : '-').padStart(6);
  console.log(`${name}: half of the times and 95 of 100 are within so many ms\n${''.padEnd(44)}  handling       drawing        list           on the canvas  between frames, most`);
  const time = async (what: string, work: () => Promise<void>, after?: () => Promise<unknown>): Promise<void> => {
    await page.waitForTimeout(300);
    await ask('noted()');
    await session?.send('Profiler.start');
    await work();
    await page.waitForTimeout(50);
    const noted = await ask<Noted>('noted()'), pair = (all: readonly number[]): string => `${at(all, 0.5)} ${at(all, 0.95)}`;
    const result = `${noted.drawn.filter((took) => took > 34).length} of ${noted.drawn.length} longer than 34 ${noted.drawn.map((took, i) => (took > 34 ? `${i}:${took.toFixed(0)}` : '')).filter(Boolean).join(' ')} ${after ? JSON.stringify(await after()) : ''}`;
    console.log(`${what.padEnd(44)}${pair(noted.handled)}  ${pair(noted.drawn)}  ${pair(noted.listed)}  ${pair(noted.late)}  ${pair(noted.frames)} ${at(noted.frames, 1)}  ${result}`);
    await page.waitForTimeout(400);        // what was put down half a pixel beside its place is put right
    const [differs, most] = await ask<readonly [number, number]>('differs()');
    if (differs > 20) { process.exitCode = 1; console.log(`  ${differs} pixels are not as they would be if all were drawn afresh, but up to ${most} of 255 lighter or darker`); }
    if (session) console.log(slowest((await session.send('Profiler.stop')).profile));
    if (pictures) await page.screenshot({ path: join(pictures, `${what.replaceAll(/\W+/g, '-')}.png`) });
  };
  // In as many steps as a hand has in a second and a half.
  const drag = async (...points: readonly (readonly [number, number])[]): Promise<void> => {
    const [first, ...others] = points.map(([x, y]) => [x + LEFT, y] as const);
    await mouse.move(...first!);
    await mouse.down();
    let from = first!;
    for (const to of others) {
      const steps = Math.round(90 / others.length);
      for (let i = 1; i <= steps; i++) await mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
      from = to;
    }
    await mouse.up();
  };
  const open = async (deck: string): Promise<boolean> => {
    if (wanted.length && !wanted.includes(deck)) return false;
    console.log(`${deck}: opened in ${(await ask<number>(`open('${deck}')`)).toFixed(0)} ms`);
    return true;
  };
  const type = async (text: string): Promise<void> => { for (const key of text) { await keyboard.press(key === ' ' ? 'Space' : key); await page.waitForTimeout(25); } };
  const near = async (shape: number): Promise<{ x: number; y: number; right: number; bottom: number; middle: number }> => {
    const [x = 0, y = 0, width = 0, height = 0] = await ask<number[]>(`frame(${shape})`);
    return { x, y, right: x + width, bottom: y + height, middle: x + width / 2 };
  };

  if (await open('shapes')) {
    await time('shapes: over them', async () => { for (let i = 0; i < 90; i++) await mouse.move(LEFT + 20 + i * 9, 20 + i * 5); });
    await time('shapes: one dragged', () => drag([37, 15], [400, 300], [700, 200]), () => ask('frame(1)'));
    await ask('undo()');
    await time('shapes: 200 dragged', async () => { await ask('select(200)'); await page.waitForTimeout(100); await drag([37, 15], [100, 200], [50, 100]); }, () => ask('frame(199)'));
    await ask('undo()');
    await time('shapes: all dragged', async () => { await ask('select(2000)'); await page.waitForTimeout(100); await drag([37, 15], [100, 200], [50, 100]); }, () => ask('frame(1999)'));
    await ask('undo()');
    await time('shapes: a rectangle around many', () => drag([2, 2], [900, 500], [500, 300]));
    await keyboard.press('Escape');
    await ask('add()');
    await page.waitForTimeout(100);
    await time('shapes: one sized', () => drag([350, 130], [600, 400], [400, 300]), () => ask('frame(2000)'));
    { const { middle, y } = await near(2000); await time('shapes: one rotated', () => drag([middle, y - 18], [middle + 200, y + 100], [middle, y + 250]), () => ask('frame(2000)')); }
    await time('shapes: written in one', () => type('the quick brown fox jumps over the lazy dog'));
  }
  if (await open('photo')) {
    await time('photo: dragged', () => drag([400, 250], [500, 300], [300, 200]), () => ask('frame(0)'));
    { const { right, bottom } = await near(0); await time('photo: sized', () => drag([right, bottom], [800, 500], [500, 300]), () => ask('frame(0)')); }
    { const { middle, y } = await near(0); await time('photo: rotated', () => drag([middle, y - 18], [middle + 200, y + 100], [middle, y + 250]), () => ask('frame(0)')); }
  }
  if (await open('table')) {
    await time('table: written in a cell', async () => { await mouse.click(LEFT + 60, 16); await type('the quick brown fox jumps over'); });
    await time('table: cells selected', () => drag([60, 16], [800, 400], [400, 200]));
    await time('table: a column made wider', () => drag([105, 200], [150, 200], [120, 200]));
    await time('table: dragged', () => drag([300, 10], [350, 40], [310, 20]), () => ask('frame(0)'));
  }
  if (await open('slides')) {
    await time('slides: the list scrolled', async () => { for (let i = 0; i < 120; i++) { await ask(`scroll(${i * 250})`); await page.waitForTimeout(8); } });
    await ask('scroll(0)');
    await time('slides: from one to the next', async () => { await mouse.click(90, 50); for (let i = 0; i < 40; i++) { await keyboard.press('ArrowDown'); await page.waitForTimeout(25); } });
    await time('slides: written in a title', async () => { await mouse.click(LEFT + 300, 80); await mouse.click(LEFT + 300, 80); await type('the quick brown fox jumps'); });
    await ask('scroll(0)');
    await time('slides: one moved in the list', async () => {
      await mouse.move(90, 50);
      await mouse.down();
      for (let i = 0; i < 90; i++) await mouse.move(90, 50 + i * 4);
      await mouse.up();
    }, () => ask('order()'));
    await time('slides: all selected and doubled', async () => { await mouse.click(90, 50); await keyboard.press('Control+a'); await page.waitForTimeout(50); await keyboard.press('Control+d'); });
  }
  console.log(`Load of the server: ${loadavg().map((load) => load.toFixed(1)).join(', ')} on ${availableParallelism()} processors`);
} finally {
  await browser.close();
  server.close();
}

// By the time in a function itself, and with all that it calls.
interface Node { readonly id: number; readonly callFrame: { readonly functionName: string; readonly url: string; readonly lineNumber: number }; readonly children?: number[] }
function slowest({ nodes, samples = [], timeDeltas = [] }: { readonly nodes: readonly Node[]; readonly samples?: readonly number[]; readonly timeDeltas?: readonly number[] }): string {
  const own = new Map<number, number>(), byId = new Map(nodes.map((node) => [node.id, node])), self = new Map<string, number>(), whole = new Map<string, number>();
  for (const [i, id] of samples.entries()) own.set(id, (own.get(id) ?? 0) + (timeDeltas[i] ?? 0) / 1000);
  const nameOf = ({ callFrame: { functionName, lineNumber, url } }: Node): string => `${functionName || '(none)'} ${url.split('/').at(-1)}:${lineNumber + 1}`;
  const visit = (node: Node, above: ReadonlySet<string>): number => {
    const name = nameOf(node), mine = own.get(node.id) ?? 0, below = new Set(above).add(name);
    const all = mine + (node.children ?? []).reduce((sum, child) => sum + visit(byId.get(child)!, below), 0);
    self.set(name, (self.get(name) ?? 0) + mine);
    if (!above.has(name)) whole.set(name, (whole.get(name) ?? 0) + all);
    return all;
  };
  visit(nodes[0]!, new Set());
  const list = (times: ReadonlyMap<string, number>): string[] => [...times].filter(([name]) => !name.startsWith('(')).sort(([, a], [, b]) => b - a).slice(0, 25).map(([name, time]) => `${time.toFixed(0).padStart(6)} ${name}`);
  const [mine, all] = [list(self), list(whole)];
  return mine.map((line, i) => `    ${line.padEnd(56)}${all[i] ?? ''}`).join('\n');
}
