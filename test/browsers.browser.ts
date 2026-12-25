// Whether Firefox and WebKit (Safari) show the same as Chromium: the scenes of scenes.ts, and the first pages of documents of
// each application, opened in the viewer.
//
//   ./dev long node test/browsers.browser.ts [--sample 10] [--browser webkit] [file or name…] [--out pairs.png]
//
// says for each page what share of it is strange (see tools/compare/pictures.ts), and draws the worst: Chromium, the other, both.
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { Page as Tab } from 'playwright';
import { type BrowserName, isBrowser, openBrowser, pixelsOf } from '../tools/browser.ts';
import { overlay, type Pixels, strangeness } from '../tools/compare/pictures.ts';
import { sample } from '../tools/compare/sample.ts';
import { APPS, findDocuments } from '../tools/documents.ts';
import { canvas } from '../tools/environment.ts';
import { serve } from '../tools/viewer/server.ts';
import { SCENES } from './scenes.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  sample: { type: 'string', default: '10' }, browser: { type: 'string', multiple: true, default: ['firefox', 'webkit'] }, out: { type: 'string', default: '../tmp/browsers.png' },
} });
const others = values.browser.filter(isBrowser), PATIENCE = 60_000, STRANGE = 0.02, WIDTH = 420;

interface Shown {
  readonly what: string;
  readonly query: string;                  // for the viewer
}
const files = names.length ? (await Promise.all(names.map(findDocuments))).flatMap(([file]) => file ?? []) : (await Promise.all(APPS.map((app) => sample(app, Number(values.sample))))).flat();
const pages: Shown[] = [
  ...names.length ? [] : Object.keys(SCENES).map((name, i) => ({ what: `scene ${name}`, query: `scenes&page=${i + 1}` })),
  ...files.map(({ path, sha256 = path }) => ({ what: path, query: `file=${encodeURIComponent(sha256)}` })),
];

const viewer = await serve(), tabs = new Map<BrowserName, Tab>();
const browsers = await Promise.all((['chromium', ...others] as const).map(async (name) => {
  const browser = await openBrowser(name);
  tabs.set(name, await browser.newPage());
  return browser;
}));

// The picture, or what went wrong.
async function look(name: BrowserName, { query }: Shown): Promise<Pixels | string> {
  const tab = tabs.get(name)!, errors: string[] = [], listen = ({ message }: Error): void => { errors.push(message); };
  tab.on('pageerror', listen);
  try {
    await tab.goto(`${viewer.url}/?${query}`);
    await tab.waitForFunction(() => ['ready', 'failed'].includes(document.body.dataset.status ?? ''), undefined, { timeout: PATIENCE });
    const isReady = await tab.evaluate(() => document.body.dataset.status === 'ready');
    return errors[0] ?? (isReady ? await pixelsOf(tab) : await tab.locator('#status').textContent() ?? 'failed');
  } catch (error) {
    // It may have crashed or be busy for good, which says nothing about the next page.
    tabs.set(name, await tab.context().browser()!.newPage());
    await tab.close().catch(() => {});
    return errors[0] ?? String(error).split('\n')[0]!;
  } finally {
    tab.off('pageerror', listen);
  }
}

const found: { readonly what: string; readonly name: BrowserName; readonly strange: number; readonly theirs: Pixels; readonly ours: Pixels }[] = [];
let failures = 0;
for (const page of pages) {
  const theirs = await look('chromium', page);
  if (typeof theirs === 'string') { console.log(`not even in Chromium: ${page.what}: ${theirs.slice(0, 150)}`); continue; }
  for (const name of others) {
    const ours = await look(name, page);
    if (typeof ours === 'string') { failures++; console.log(`FAILED  ${name.padEnd(8)} ${page.what}: ${ours.slice(0, 300)}`); continue; }
    const strange = strangeness(ours, theirs);
    console.log(`${(strange * 100).toFixed(1).padStart(5)}%  ${name.padEnd(8)} ${page.what}`);
    if (strange > STRANGE) found.push({ what: page.what, name, strange, theirs, ours });
  }
}
await Promise.all(browsers.map((browser) => browser.close()));
await viewer.close();

const worst = found.sort((a, b) => b.strange - a.strange).slice(0, 12);
if (worst.length) {
  const heights = worst.map(({ theirs }) => Math.min(WIDTH * 1.3, Math.round((WIDTH * theirs.height) / theirs.width)) + 16);
  const { canvas: sheet, context } = canvas(3 * WIDTH, heights.reduce((sum, height) => sum + height, 0));
  let y = 0;
  for (const [i, { what, name, strange, theirs, ours }] of worst.entries()) {
    [theirs, ours, overlay(ours, theirs)].forEach((picture, column) => {
      const { canvas: whole, context: own } = canvas(picture.width, picture.height);
      const image = own.createImageData(picture.width, picture.height);
      image.data.set(picture.data);
      own.putImageData(image, 0, 0);
      const width = WIDTH - 4, scale = width / picture.width, height = Math.min(heights[i]! - 16, picture.height * scale);
      context.drawImage(whole as never, 0, 0, picture.width, height / scale, column * WIDTH, y + 14, width, height);
    });
    context.fillStyle = 'black';
    context.font = '11px sans-serif';
    context.fillText(`${name} ${(strange * 100).toFixed(1)}% ${what.slice(-110)}`, 2, y + 11);
    y += heights[i]!;
  }
  await writeFile(values.out, sheet.toBuffer('image/png'));
  console.log(`The worst ${worst.length}: ${values.out}`);
}
console.log(failures ? `${failures} failed` : 'All of them open');
process.exitCode = failures ? 1 : 0;
