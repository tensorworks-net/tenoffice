// Plays slide shows in Chromium with the little application of test/app/show.ts, and says how many frames a second there
// were, how long painting one took, and which steps were slow.
//
//   ./dev node test/show.browser.ts                      a deck made here, with everything that a show has: whether it does what it should
//   ./dev node test/show.browser.ts <files, or paths in the corpus> [--pictures directory] [--moments 0.2,0.5,0.8] [--slides 1-5] [--slow 20]
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { basename, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { Page } from 'playwright';
import { openBrowser } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import type * as app from './app/show.ts';
import { showOfEverything } from './show-deck.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { pictures: { type: 'string' }, moments: { type: 'string', default: '0.15,0.5,0.85' }, slides: { type: 'string' }, slow: { type: 'string', default: '16' } } });
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'app/show.ts') }, bundle: true, splitting: true, minify: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const files = new Map<string, Uint8Array>(outputFiles.map(({ path, contents }) => [path, contents]));
const STYLE = 'body { margin: 0; background: #444; display: grid; grid-template-columns: 960px 480px } canvas { width: 100% } #slide { grid-row: 1 / 5 } pre, output { color: white; font: 16px sans-serif; white-space: pre-wrap }';
const server = createServer(({ url = '/' }, response) => {
  const file = files.get(url);
  response.setHeader('content-type', url.endsWith('.js') ? 'text/javascript' : file ? 'application/octet-stream' : 'text/html');
  response.end(file ?? `<!doctype html><meta charset=utf-8><style>${STYLE}</style><body><script type=module src=/app.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

declare global { var SlideShow: typeof app.SlideShow; var playing: app.SlideShow; }
const browser = await openBrowser();
let failed = false;
const fail = (what: string): void => { failed = true; console.log(`WRONG: ${what}`); };
async function open(file: Uint8Array): Promise<Page> {
  files.set('/deck', file);
  const page = await browser.newPage({ viewport: { width: 1440, height: 640 } });
  page.on('pageerror', (error) => fail(`error in the page: ${error.stack ?? error.message}`));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.SlideShow');
  await page.evaluate(async () => {
    globalThis.playing = await SlideShow.open(new Uint8Array(await (await fetch('/deck')).arrayBuffer()));
    playing.present();
  });
  return page;
}

interface Played { readonly frames: number; readonly seconds: number; readonly paint: readonly number[]; readonly worst: number }

// Presses a key and waits until nothing moves any more, at most so long.
const play = (page: Page, key: string, most = 6): Promise<Played> => page.evaluate(async ([key, most]) => {
  const frame = (): Promise<number> => new Promise((done) => { requestAnimationFrame(done); });
  await frame();
  playing.frames.length = 0;
  const start = await frame(), gaps: number[] = [];
  playing.press(key);
  let last = start, count = 0, still = 0;
  while (last - start < most * 1000 && still < 3) { // a slide that goes on by itself paints nothing in the frame in which it does
    const now = await frame(), { length } = playing.frames;
    if (length === count) { still++; continue; }
    gaps.push(now - last);
    [last, count, still] = [now, length, 0];
  }
  return { frames: gaps.length, seconds: (last - start) / 1000, paint: [...playing.frames], worst: Math.max(...gaps) };
}, [key, most] as const);

async function perform(name: string, file: Uint8Array): Promise<void> {
  const page = await open(file), slow: string[] = [], all: number[] = [], [from = 1, to = Infinity] = values.slides?.split('-').map(Number) ?? [];
  let frames = 0, seconds = 0;
  if (from > 1) { await page.keyboard.type(String(from)); await page.keyboard.press('Enter'); }
  const at = (): Promise<{ slide: number; step: number }> => page.evaluate(() => ({ slide: playing.number, step: playing.state.clicks.length }));
  for (let i = 0; i < 300; i++) {
    const played = await play(page, 'ArrowRight'), { slide, step } = await at();
    if (process.env['VERBOSE']) console.log(slide, step, played.frames, played.seconds.toFixed(2), median(played.paint).toFixed(1), Math.max(...played.paint).toFixed(1));
    if (!slide || slide > to) break;
    frames += played.frames;
    seconds += played.seconds;
    all.push(...played.paint);
    const worst = Math.max(...played.paint);
    if (worst > Number(values.slow)) slow.push(`slide ${slide} step ${step}: ${played.frames} frames in ${played.seconds.toFixed(1)} s, painting ${median(played.paint).toFixed(1)}, at most ${worst.toFixed(1)} ms`);
    if (values.pictures && played.seconds > 0.2) await pictures(page, `${values.pictures}/${name}-${slide}-${step}`, played.seconds);
  }
  console.log(`${name}: ${(frames / (seconds || 1)).toFixed(0)} frames a second in ${seconds.toFixed(0)} s, painting one ${median(all).toFixed(1)} ms, one in a hundred over ${quantile(all, 0.99).toFixed(1)} ms`);
  for (const line of slow.slice(0, 12)) console.log(`  ${line}`);
  await page.close();
}
const quantile = (numbers: readonly number[], share: number): number => numbers.toSorted((a, b) => a - b)[Math.floor((numbers.length - 1) * share)] ?? 0;
const median = (numbers: readonly number[]): number => quantile(numbers, 0.5);

// Back, and the same step once more, standing still at some moments.
async function pictures(page: Page, path: string, seconds: number): Promise<void> {
  for (const share of values.moments.split(',').map(Number)) {
    const data = await page.evaluate((after) => playing.pictureAt(after), seconds * share);
    await writeFile(`${path}-${String(share * 100).padStart(2, '0')}.jpg`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
  }
}

try {
  if (values.pictures) await mkdir(values.pictures, { recursive: true });
  if (positionals.length) {
    for (const one of positionals) {
      const path = isAbsolute(one) ? one : join(LAB, 'corpus', one);
      try { await perform(basename(path).replace(/\.\w+$/, '').slice(0, 40), await readFile(path)); } catch (error) { fail(`${one}: ${String(error).slice(0, 300)}`); }
    }
  } else await showOfEverything(open, fail, values.pictures);
} finally {
  await browser.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
