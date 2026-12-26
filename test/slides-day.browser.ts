// A day's work by hand: three presentations made from nothing in the program of test/input/slides-day.ts, by the pointer, keys and the
// clipboard only. A pitch of twelve slides, a lesson with equations and a video, and a poster of sixty shapes. Each is saved in every
// format, opened again and compared; the pictures are for looking at.
//
//   ./dev node test/slides-day.browser.ts [pitch lesson poster] [--browser firefox (or webkit)] [--pictures directory] [--log]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import type { Page } from 'playwright';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import type { Presentation } from '../src/slides/model.ts';
import { summaryOf } from './slides-day/summary.ts';

const { values: { browser: name, pictures, log }, positionals } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' }, pictures: { type: 'string' }, log: { type: 'boolean', default: false } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'input/slides-day.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'],
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
if (pictures) await mkdir(pictures, { recursive: true });

let failed = 0;
const wrong = (what: string): void => { failed++; console.log('WRONG', what); };
type Point = readonly [x: number, y: number];
interface Seen { readonly type: string; readonly name: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly text: string }

// Somebody at the program, who sees what is on the slide, and does all with the pointer and the keys. Places are points on the slide.
class Hand {
  readonly page: Page;
  readonly deck: string;
  zoom = 1;
  constructor(page: Page, deck: string) { this.page = page; this.deck = deck; }

  async still(): Promise<void> { await this.page.waitForFunction('app.isReady'); }
  async look(): Promise<void> { this.zoom = await this.page.evaluate('app.zoom()'); }
  on([x, y]: Point): [number, number] { return [180 + x * this.zoom, 94 + y * this.zoom]; }

  async button(name: string): Promise<void> { await this.page.locator('#bar button', { hasText: new RegExp(`^${name.replace('+', '\\+')}$`) }).click(); }
  async choose(list: string, what: string): Promise<void> { await this.page.locator(`#bar select[name="${list}"]`).selectOption(what); }
  async keys(...keys: readonly string[]): Promise<void> { for (const key of keys) await this.page.keyboard.press(key); }
  async type(text: string): Promise<void> {
    for (const [i, line] of text.split('\n').entries()) {
      if (i) await this.keys('Enter');
      await this.page.keyboard.type(line, { delay: 2 });
    }
  }
  // Who points at something has seen it. Keys do not wait.
  async click(at: Point, count = 1): Promise<void> {
    await this.still();
    await this.page.mouse.click(...this.on(at), { clickCount: count });
  }
  async drag(from: Point, to: Point, held?: 'Control' | 'Shift' | 'Alt'): Promise<void> { await this.hand([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to], held); }
  async hand(way: readonly Point[], held?: 'Control' | 'Shift' | 'Alt'): Promise<void> {
    const { mouse, keyboard } = this.page, [first, ...rest] = way.map((at) => this.on(at));
    await this.still();
    await mouse.move(...first!);
    if (held) await keyboard.down(held);
    await mouse.down();
    for (const at of rest) await mouse.move(...at, { steps: 3 });
    await mouse.up();
    if (held) await keyboard.up(held);
  }
  async slideInList(index: number): Promise<void> {
    await this.page.evaluate(`document.querySelector('#list').scrollTop = ${index * 88 - 100}`);
    const top = await this.page.evaluate<number>(`document.querySelector('#list').scrollTop`);
    await this.page.mouse.click(80, 84 + index * 88 + 44 - top);
  }
  async file(button: string, path: string | { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }): Promise<void> {
    const choosing = this.page.waitForEvent('filechooser');
    await this.button(button);
    await (await choosing).setFiles(path);
  }
  async notes(text: string): Promise<void> { await this.page.locator('textarea').click(); await this.page.keyboard.type(text); }

  document(): Promise<Presentation> { return this.page.evaluate('app.document'); }
  seen(): Promise<readonly Seen[]> { return this.page.evaluate('app.seen()'); }
  async find(what: string | ((seen: Seen) => boolean)): Promise<Seen> {
    const all = await this.seen(), found = all.find((one) => (typeof what === 'string' ? one.text.startsWith(what) || one.name === what : what(one)));
    if (!found) throw new Error(`${String(what)} is not among ${all.map(({ name, text }) => `${name}: ${text}`).join('; ')}`);
    return found;
  }
  async middle(what: string | ((seen: Seen) => boolean)): Promise<Point> { const { x, y, width, height } = await this.find(what); return [x + width / 2, y + height / 2]; }

  // That these are among the lines that a deck is told in (./slides-day/summary.ts).
  async says(what: string, ...lines: readonly string[]): Promise<void> {
    const all = summaryOf(await this.document());
    for (const line of lines) await this.check(`${what}: ${line}`, true, all.some((one) => one.includes(line)));
  }
  async check(what: string, wanted: unknown, is: unknown): Promise<void> {
    const same = JSON.stringify(is) === JSON.stringify(wanted);
    if (!same) wrong(`${this.deck}: ${what}\n  wanted ${JSON.stringify(wanted)}\n  is     ${JSON.stringify(is)}`);
    else if (log) console.log('as it should be', what);
  }
  async picture(name: string): Promise<void> {
    await this.still();
    if (pictures) await this.page.screenshot({ path: join(pictures, `${this.deck}-${name}.png`) });
  }
  async slow(while_: string): Promise<void> {
    const slow = await this.page.evaluate<{ what: string; ms: number; own: number }[]>('app.slow()');
    if (slow.length) console.log(`  slow while ${while_}:`, slow.sort((a, b) => b.ms - a.ms).slice(0, 5).map(({ what, ms, own }) => `${what} ${ms} ms (${own} its own)`).join(', '));
  }
}

const DECKS = { pitch: (await import('./slides-day/pitch.ts')).pitch, lesson: (await import('./slides-day/lesson.ts')).lesson, poster: (await import('./slides-day/poster.ts')).poster };
export type { Hand, Point };

const browser = await openBrowser(name);
try {
  for (const [deck, work] of Object.entries(DECKS)) {
    if (positionals.length && !positionals.includes(deck)) continue;
    const context = await browser.newContext({ viewport: { width: 1280, height: 760 }, acceptDownloads: true, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) });
    const page = await context.newPage(), hand = new Hand(page, deck), begin = performance.now();
    page.on('pageerror', (error) => { wrong(`${deck}: an error in the page: ${error.stack ?? error.message}`); });
    page.on('console', (message) => { if (message.type() === 'error') wrong(`${deck}: ${message.text()}`); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.waitForFunction('globalThis.app');
    await hand.look();
    await work(hand);
    await hand.still();
    const made = await hand.document(), mine = summaryOf(made);
    console.log(`${deck}: ${made.slides.length} slides in ${Math.round((performance.now() - begin) / 1000)} s`);
    await photograph(hand, 'made', made.slides.length);
    for (const format of ['pptx', 'odp', 'ppt'] as const) {
      const downloading = page.waitForEvent('download');
      await hand.choose('Save', format);
      const path = join(pictures ?? '.', `${deck}.${format}`), bytes = await readFile(await (await downloading).path());
      if (pictures) await writeFile(path, bytes);
      const lost = await page.evaluate<unknown[]>('app.lost'), opened = await page.evaluate<number>('app.opened');
      await hand.file('Open', pictures ? path : await (await downloading).path());
      await page.waitForFunction(`app.opened > ${opened}`);
      const back = summaryOf(await hand.document());
      const missing = mine.filter((line) => !back.includes(line)), more = back.filter((line) => !mine.includes(line));
      console.log(`${deck}.${format}: ${Math.round(bytes.length / 1024)} KB, ${lost.length} warnings${lost.length ? ` ${JSON.stringify(lost).slice(0, 600)}` : ''}`);
      if (missing.length || more.length) console.log(`  was   ${missing.slice(0, 12).join('\n        ')}\n  now   ${more.slice(0, 12).join('\n        ')}`);
      if (format === 'pptx' && (missing.length || more.length)) wrong(`${deck}.pptx is not what was made`);
      await photograph(hand, format, made.slides.length);
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} are not as they should be` : 'All is as it should be');
if (failed) process.exitCode = 1;

// Every slide as it is seen, one after the other.
async function photograph(hand: Hand, name: string, count: number): Promise<void> {
  if (!pictures) return;
  for (let i = 0; i < count; i++) {
    await hand.slideInList(i);
    await hand.still();
    await hand.page.waitForTimeout(60);
    await hand.page.locator('#stage').screenshot({ path: join(pictures, `${hand.deck}-${name}-${String(i + 1).padStart(2, '0')}.png`) });
  }
}
