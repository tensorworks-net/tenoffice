// Plays slide shows in Chromium with the little application of test/app/show.ts, and says how many frames a second there
// were, how long the longest wait for one was, and how soon a click was answered. So long a --pause there is before each.
//
//   ./dev node test/show.browser.ts                      a deck made here, with everything that a show has, in the windows of the audience
//                                                        and of the speaker: whether it does what it should
//   ./dev node test/show.browser.ts <files, or paths in the corpus> [--slides 1-5] [--pause 1] [--slow 34] [--pictures directory] [--moments 0.2,0.5,0.8]
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { basename, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { BrowserContext, Page } from 'playwright';
import { openBrowser } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import type * as app from './app/show.ts';
import { showOfEverything, twoWindows } from './show-deck.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { pictures: { type: 'string' }, moments: { type: 'string', default: '0.15,0.5,0.85' }, slides: { type: 'string' }, pause: { type: 'string', default: '1' }, slow: { type: 'string', default: '34' } } });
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
// Pages of one context are windows that hear of each other.
async function open(file: Uint8Array, { isSpeaker = true, context = undefined as BrowserContext | undefined } = {}): Promise<Page> {
  files.set('/deck', file);
  const page = await (context ?? browser).newPage(context ? undefined : { viewport: { width: 1440, height: 640 } });
  page.on('pageerror', (error) => fail(`error in the page: ${error.stack ?? error.message}`));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.SlideShow');
  await page.evaluate(async (isSpeaker) => {
    globalThis.playing = await SlideShow.open(new Uint8Array(await (await fetch('/deck')).arrayBuffer()), { isSpeaker });
  }, isSpeaker);
  return page;
}

// Milliseconds. `answer`: until something has changed on the screen; `wait`: the longest between two pictures from then on.
interface Played { readonly frames: number; readonly length: number; readonly paint: readonly number[]; readonly wait: number; readonly answer: number }

// Presses a key and waits until nothing moves any more, at most so many seconds.
const play = (page: Page, key: string, most = 6): Promise<Played> => page.evaluate(async ([key, most]) => {
  const { painted } = playing, isOver = (): boolean => painted.length > 0 && !painted.at(-1)!.isMoving;
  await new Promise(requestAnimationFrame);
  painted.length = 0;
  const start = performance.now();
  playing.press(key);
  while (performance.now() - start < most * 1000 && !isOver()) await new Promise(requestAnimationFrame);
  const times = painted.map(({ at }) => at), first = Math.min(1, times.length - 1); // the first shows how it was when it began
  return {
    frames: times.length, length: (times.at(-1) ?? start) - (times[0] ?? start), paint: painted.map(({ took }) => took),
    wait: Math.max(0, ...times.slice(first + 1).map((at, i) => at - times[first + i]!)), answer: (times[first] ?? start) - start,
  };
}, [key, most] as const);

async function perform(name: string, file: Uint8Array): Promise<void> {
  const page = await open(file), slow: string[] = [], all: Played[] = [], [from = 1, to = Infinity] = values.slides?.split('-').map(Number) ?? [];
  if (from > 1) { await page.keyboard.type(String(from)); await page.keyboard.press('Enter'); }
  for (let i = 0; i < 300; i++) {
    await page.waitForTimeout(Number(values.pause) * 1000);
    const played = await play(page, 'ArrowRight'), { slide, step } = await page.evaluate(() => ({ slide: playing.number, step: playing.state.clicks.length }));
    if (!slide || slide > to) break;
    all.push(played);
    const line = `slide ${slide} step ${step}: answered after ${played.answer.toFixed(0)} ms, ${played.frames} frames in ${(played.length / 1000).toFixed(1)} s, at most ${played.wait.toFixed(0)} ms for one, painting ${median(played.paint).toFixed(1)}`;
    if (process.env['VERBOSE']) console.log(line);
    if (played.answer > 100 || played.wait > Number(values.slow)) slow.push(line);
    if (values.pictures && played.length > 200) await pictures(page, `${values.pictures}/${name}-${slide}-${step}`, played.length / 1000);
  }
  const frames = sum(all.map(({ frames }) => Math.max(0, frames - 1))), seconds = sum(all.map(({ length }) => length)) / 1000, answers = all.map(({ answer }) => answer);
  console.log(`${name}: ${(frames / (seconds || 1)).toFixed(0)} frames a second in ${seconds.toFixed(0)} s, at most ${Math.max(...all.map(({ wait }) => wait)).toFixed(0)} ms for one; `
    + `clicks answered after ${median(answers).toFixed(0)} ms, at most ${Math.max(...answers).toFixed(0)}, the first after ${answers[0]?.toFixed(0)}`);
  for (const line of slow.slice(0, 12)) console.log(`  ${line}`);
  await page.close();
}
const sum = (numbers: readonly number[]): number => numbers.reduce((all, one) => all + one, 0);
const median = (numbers: readonly number[]): number => numbers.toSorted((a, b) => a - b)[Math.floor((numbers.length - 1) / 2)] ?? 0;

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
  } else {
    await showOfEverything(open, fail, values.pictures);
    await twoWindows(open, await browser.newContext({ viewport: { width: 1440, height: 640 } }), fail, values.pictures);
  }
} finally {
  await browser.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
