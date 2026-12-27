// Films and sounds on slides in real browsers: at a click, by themselves and across slides, trimmed, faded, at a volume, with
// what waits for a bookmark in one, and the picture that stands for a film before it plays; in a show and beside one.
//
//   ./dev light node test/media.browser.ts [chromium] [firefox] [webkit]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { build } from 'esbuild';
import type { Page } from 'playwright';
import type { Media } from '../src/core/document/document.ts';
import type { Picture } from '../src/core/drawing/model.ts';
import { encodePng } from '../src/core/image/png.ts';
import { createPresentation, picture, pictureFrom, shape, write, type Presentation, type Slide, type TimeNode } from '../src/slides/index.ts';
import { isBrowser, openBrowser, type BrowserName } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import type * as app from './app/show.ts';
import { tone } from './show-deck.ts';

declare global { var SlideShow: typeof app.SlideShow; var playing: app.SlideShow; var heard: HTMLMediaElement[] }

// ---- the deck ----

// Brighter by 40 of 255 with each second, so that what is seen tells how far it is.
const work = await mkdtemp(join(LAB, 'tmp/media-')); // written into a file: how long it is can only be said at its beginning once it is over
function film(seconds: number): Media {
  const path = join(work, `${seconds}.webm`);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=black:size=320x180:rate=25:duration=${seconds},format=gray,geq=lum='16+floor(T)*34'`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libopus', '-pix_fmt', 'yuv420p', path]);
  return { type: 'video/webm', data: new Uint8Array(readFileSync(path)) };
}
const long = film(6);
const FRAME = { x: 480, y: 160, width: 320, height: 180 }, LATE = { x: 40, y: 400, width: 100, height: 100 };
const poster = pictureFrom(encodePng({ width: 16, height: 9, data: Uint8Array.from({ length: 16 * 9 * 4 }, (_, i) => [255, 0, 0, 255][i % 4]!) }));
const RED = 'poster';

function deck(): Presentation {
  const plain = createPresentation({ slides: [
    { name: 'click', content: picture(poster, { frame: FRAME, plays: long }) },
    { name: 'itself', content: [picture(poster, { frame: FRAME, plays: long }), shape('rect', LATE, { fill: { type: 'solid', color: { rgb: '00FF00' } } })] },
    { name: 'across', content: picture(poster, { frame: FRAME, plays: tone(2) }) },
    { name: 'still' }, { name: 'silent' },
    { name: 'again', content: picture(poster, { frame: FRAME, plays: film(1) }) }, { name: 'a part again', content: picture(poster, { frame: FRAME, plays: long }) },
  ] });
  const [click, itself, across, still, silent, again, part] = plain.slides as [Slide, Slide, Slide, Slide, Slide, Slide, Slide];
  const [player, late] = itself.shapes.slice(-2) as [Picture, Picture], sound = across.shapes.at(-1) as Picture;
  const starts = ({ id }: Picture): TimeNode => ({ type: 'command', command: { type: 'call', text: 'playFrom(0.0)' }, duration: 4, fill: 'hold', target: { shape: id } });
  const plays = (own: Picture, kind: 'video' | 'audio', media: TimeNode['media'], more: Partial<TimeNode> = {}): TimeNode => ({ type: kind, fill: 'hold', start: [{ delay: 'indefinite' }], target: { shape: own.id }, media: media!, ...more });
  const waits: TimeNode = { type: 'sequence', nodeType: 'interactiveSeq', start: [{ event: 'onMediaBookmark', delay: 0, target: { shape: player.id, bookmark: 'Three' } }], children: [
    { type: 'parallel', fill: 'hold', start: [{ delay: 0 }], children: [{ type: 'set', duration: 0.001, fill: 'hold', attribute: ['style.visibility'], to: 'visible', target: { shape: late.id } }] },
  ] };
  const timed = (slide: Slide, children: TimeNode[]): Slide => ({ ...slide, timing: { root: { type: 'parallel', nodeType: 'tmRoot', children } } });
  // From 0.6 seconds to 5, at 40 %, coming up and dying away in one each, with a bookmark at 3
  const trimmed: Picture = { ...player, media: { ...player.media!, start: 0.6, end: 1, fadeIn: 1, fadeOut: 1, bookmarks: [{ name: 'Three', at: 3 }] } };
  const forever = (slide: Slide, cut: Partial<NonNullable<Picture['media']>> = {}): Slide => {
    const own = slide.shapes.at(-1) as Picture;
    return timed({ ...slide, shapes: slide.shapes.map((one) => (one === own ? { ...own, media: { ...own.media!, ...cut } } : one)) }, [starts(own), plays(own, 'video', { volume: 0.5 }, { repeat: 'indefinite' })]);
  };
  return { ...plain, slides: [
    click,
    timed({ ...itself, shapes: itself.shapes.map((one) => (one === player ? trimmed : one)) }, [starts(player), plays(player, 'video', { volume: 0.4 }), waits]),
    timed(across, [starts(sound), plays(sound, 'audio', { volume: 0.6, slides: 2 }, { repeat: 'indefinite' })]),
    still, silent, forever(again), forever(part, { start: 4.4, end: 0.6 }),
  ] };
}

// ---- the page ----

const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'app/show.ts'), beside: join(import.meta.dirname, 'app/beside.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const files = new Map<string, Uint8Array>(outputFiles.map(({ path, contents }) => [path, contents]));
files.set('/deck', await write(deck()));
await rm(work, { recursive: true });
const server = createServer(({ url = '/' }, response) => {
  const file = files.get(url);
  response.setHeader('content-type', url.endsWith('.js') ? 'text/javascript' : file ? 'application/octet-stream' : 'text/html');
  response.end(file ?? `<!doctype html><meta charset=utf-8><style>body { margin: 0 } canvas { width: 960px }</style><body><script type=module src=${url === '/beside' ? '/beside.js' : '/app.js'}></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

interface Heard { readonly at: number; readonly volume: number; readonly goes: boolean; readonly muted: boolean }
interface Seen { readonly light: number | typeof RED | string; readonly isLate: boolean; readonly heard: readonly Heard[] }

// What the film's place on the slide and the other shape show, and what every player is doing.
const look = (page: Page): Promise<Seen> => page.evaluate(([red]) => {
  const canvas = document.querySelector('canvas')!, context = canvas.getContext('2d')!, zoom = canvas.width / 960;
  const [r = 0, g = 0, b = 0] = context.getImageData(640 * zoom, 250 * zoom, 1, 1).data, [late = 0, , blue = 0] = context.getImageData(90 * zoom, 450 * zoom, 1, 1).data;
  return {
    light: r > 200 && g < 60 && b < 60 ? red! : Math.max(r, g, b) - Math.min(r, g, b) < 12 ? r : `${r} ${g} ${b}`, isLate: late < 60 && blue < 60,
    heard: globalThis.heard.filter(({ currentSrc, src }) => src || currentSrc).filter((one) => one.getAttribute('src')).map(({ currentTime, volume, paused, ended, muted }) => ({ at: currentTime, volume, goes: !paused && !ended, muted })),
  };
}, [RED]);
// Every element that the page makes for a film or a sound
const LISTENS = `globalThis.heard = []; const make = document.createElement.bind(document);
  document.createElement = (name, ...rest) => { const made = make(name, ...rest); if (name === 'video' || name === 'audio') heard.push(made); return made; };`;

async function perform(name: BrowserName): Promise<boolean> {
  const browser = await openBrowser(name), page = await browser.newPage({ viewport: { width: 1000, height: 600 } }), wrong: string[] = [];
  const expect = async (what: string, isRight: (seen: Seen) => boolean, seconds = 1.5): Promise<Seen> => {
    const until = performance.now() + seconds * 1000;
    let seen = await look(page);
    while (!isRight(seen) && performance.now() < until) { await page.waitForTimeout(30); seen = await look(page); }
    if (process.env['VERBOSE']) console.log(name, what, JSON.stringify(seen));
    if (!isRight(seen)) wrong.push(`${what}: ${JSON.stringify(seen)}`);
    return seen;
  };
  page.on('pageerror', (error) => wrong.push(`error in the page: ${error.stack ?? error.message}`));
  await page.addInitScript(LISTENS);
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, isNear = (a: number, b: number, much = 0.3): boolean => Math.abs(a - b) < much;
  // A second of the film for each 40 of light, in the browsers' ways of turning 16…235 into 0…255
  const shows = ({ light }: Seen, second: number): boolean => typeof light === 'number' && isNear(light, second * 39.6, 30);
  try {
    for (const path of ['/', '/beside'] as const) {
      const where = path === '/' ? 'in a show' : 'beside one';
      await page.goto(address + path);
      await page.waitForFunction(path === '/' ? 'globalThis.SlideShow' : 'globalThis.isReady');
      if (path === '/') await page.evaluate(async () => { globalThis.playing = await SlideShow.open(new Uint8Array(await (await fetch('/deck')).arrayBuffer())); });
      await expect(`the picture before a film begins, ${where}`, ({ light, heard }) => light === RED && !heard.some(({ goes }) => goes), 5);
      await page.mouse.click(640, 250);
      await expect(`a film at a click, ${where}`, (seen) => seen.heard.length === 1 && seen.heard[0]!.goes && isNear(seen.heard[0]!.volume, 0.8, 0.01) && seen.heard[0]!.at > 1.2 && shows(seen, 1), 4);
      await page.mouse.click(640, 250);
      await expect(`it stands at the next, ${where}`, ({ heard }) => heard.length === 1 && !heard[0]!.goes);
      await page.waitForTimeout(400); // a busy browser may still have a picture under way
      const stands = await expect(`with a picture, ${where}`, ({ heard }) => heard.length === 1 && !heard[0]!.goes);
      await page.waitForTimeout(700);
      await expect(`it still does, ${where}`, ({ heard, light }) => heard[0]?.at === stands.heard[0]?.at && light === stands.light, 0);
      await page.mouse.click(640, 250);
      await expect(`it goes on at another, ${where}`, (seen) => seen.heard[0]!.goes && seen.heard[0]!.at > stands.heard[0]!.at + 0.8 && seen.heard[0]!.at < stands.heard[0]!.at + 2 && shows(seen, Math.floor(seen.heard[0]!.at)), 2.5);
    }

    await page.goto(address);
    await page.waitForFunction('globalThis.SlideShow');
    await page.evaluate(async () => { globalThis.playing = await SlideShow.open(new Uint8Array(await (await fetch('/deck')).arrayBuffer())); });
    await page.keyboard.press('ArrowRight');
    const first = await expect('a film by itself begins where it is trimmed to, silent', ({ heard, isLate }) => heard.length === 1 && heard[0]!.goes && heard[0]!.at >= 0.55 && !isLate);
    if (first.heard[0] && (first.heard[0].at > 1.2 || !isNear(first.heard[0].volume, 0.4 * Math.max(0, first.heard[0].at - 0.6), 0.06))) wrong.push(`it comes up from nothing: ${JSON.stringify(first.heard)}`);
    await expect('then it is as loud as it should be', ({ heard }) => heard[0]!.at > 1.65 && isNear(heard[0]!.volume, 0.4, 0.01), 2.5);
    const reached = await expect('what waits for a bookmark is there', ({ isLate }) => isLate, 3);
    if (!isNear(reached.heard[0]?.at ?? 0, 3, 0.35)) wrong.push(`the bookmark is at 3: ${JSON.stringify(reached.heard)}`);
    await expect('it dies away', ({ heard }) => heard[0]!.at > 4.3 && isNear(heard[0]!.volume, 0.4 * (5 - heard[0]!.at), 0.06), 3);
    const over = await expect('and is over before the end of its file', ({ heard }) => heard.length === 1 && !heard[0]!.goes, 2);
    if (!isNear(over.heard[0]?.at ?? 0, 5, 0.25)) wrong.push(`it ends at 5: ${JSON.stringify(over.heard)}`);

    await page.keyboard.press('ArrowRight');
    await expect('a sound by itself', ({ heard }) => heard.length === 1 && heard[0]!.goes && isNear(heard[0]!.volume, 0.6, 0.01), 2);
    await page.waitForTimeout(1200);
    const before = await look(page);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    await expect('goes on across slides', ({ heard }) => heard.length === 1 && heard[0]!.goes && heard[0]!.at > before.heard[0]!.at, 0);
    await expect('and begins again', ({ heard }) => heard[0]!.goes && heard[0]!.at < 1, 2.5);
    await page.keyboard.press('ArrowRight');
    await expect('until it has been on two', ({ heard }) => !heard.length, 1);

    for (const [what, second] of [['a film again and again', 0], ['a part of one', 4]] as const) {
      await page.keyboard.press('ArrowRight');
      // The new player may already be running while the canvas still shows the film on the previous slide.
      await expect(what, (seen) => seen.heard.length === 1 && seen.heard[0]!.goes && shows(seen, second), 3);
      // What stands for a film before it plays is not to be seen between its end and its beginning.
      const { laps, stills } = await page.evaluate(async () => {
        const context = document.querySelector('canvas')!.getContext('2d')!, zoom = context.canvas.width / 960, [element] = globalThis.heard.slice(-1), start = performance.now();
        let laps = 0, stills = 0, before = 0;
        while (performance.now() - start < 3500) {
          await new Promise(requestAnimationFrame);
          const [r = 0, g = 0] = context.getImageData(640 * zoom, 250 * zoom, 1, 1).data;
          if (r > 200 && g < 60) stills++;
          if (element!.currentTime < before) laps++;
          before = element!.currentTime;
        }
        return { laps, stills };
      });
      if (laps < 2 || stills) wrong.push(`${what}: ${laps} laps, ${stills} times without a picture`);
    }
  } catch (error) { wrong.push(String(error).slice(0, 400)); } finally { await browser.close(); }
  console.log(wrong.length ? `${name}: WRONG\n  ${wrong.join('\n  ')}` : `${name}: films and sounds do what they should`);
  return !wrong.length;
}

const names = process.argv.slice(2).filter(isBrowser), results: boolean[] = [];
for (const name of names.length ? names : (['chromium', 'firefox', 'webkit'] as const)) results.push(await perform(name));
server.close();
process.exitCode = results.every(Boolean) ? 0 : 1;
