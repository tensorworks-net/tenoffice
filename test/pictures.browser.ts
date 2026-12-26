// Whether a page as SVG looks the same in browsers that have none of its fonts: with its fonts in it, and with its letters as shapes.
//
//   ./dev node test/pictures.browser.ts [--sample 6] [--browser firefox] [file or name…] [--out ../tmp/pictures.png]
//
// says for each page what share of it is strange (see tools/compare/pictures.ts) beside the PNG that is made of it here, and how large
// the files are.
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Browser, chromium, firefox, webkit } from 'playwright';
import { imagesIn, loadImages } from '../src/core/paint/images.ts';
import { pictureOf, type PictureOptions } from '../src/core/paint/picture/index.ts';
import type { Page } from '../src/core/paint/scene.ts';
import { type BrowserName, isBrowser } from '../tools/browser.ts';
import { overlay, type Pixels, strangeness } from '../tools/compare/pictures.ts';
import { sample } from '../tools/compare/sample.ts';
import { LAB } from '../tools/corpus/source.ts';
import { APPS, findDocuments, pagesOf, readDocument } from '../tools/documents.ts';
import { canvas, decodeImage, fontsOf, newCanvas } from '../tools/environment.ts';
import { root } from '../tools/lab-fonts.ts';
import { sceneImages, SCENES } from './scenes.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  sample: { type: 'string', default: '6' }, browser: { type: 'string', multiple: true, default: ['chromium', 'firefox', 'webkit'] }, out: { type: 'string', default: '../tmp/pictures.png' },
} });
const KINDS = ['fonts', 'shapes'] as const, SCALE = 4 / 3;

// Only one font, for Chromium cannot do without any, and one that everybody sees to be the wrong one.
const room = mkdtempSync(join(tmpdir(), 'fonts-'));
copyFileSync(join(root, 'libreoffice/DejaVuSansMono-Bold.ttf'), join(room, 'only.ttf'));
writeFileSync(join(room, 'fonts.conf'), `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${room}</dir><cachedir>${room}</cachedir></fontconfig>`);
const BROWSERS = { chromium, firefox, webkit }, env = { ...process.env, FONTCONFIG_FILE: join(room, 'fonts.conf') };
const browsers = new Map<BrowserName, Browser>();
for (const name of values.browser.filter(isBrowser)) browsers.set(name, await BROWSERS[name].launch({ env, ...(name === 'chromium' && { args: ['--font-render-hinting=none'] }), ...(name === 'firefox' && { firefoxUserPrefs: { 'gfx.color_management.mode': 2 } }) }));

async function pixelsOf(png: Uint8Array): Promise<Pixels> {
  const image = await decodeImage(png, 'image/png') as unknown as { readonly width: number; readonly height: number }, { canvas: { width, height }, context } = canvas(image.width, image.height);
  context.drawImage(image as never, 0, 0);
  return { width, height, data: new Uint8ClampedArray(context.getImageData(0, 0, width, height).data) };
}

async function* pages(): AsyncGenerator<{ readonly what: string; readonly page: Page; readonly options: PictureOptions }> {
  const createCanvas = newCanvas;
  if (!names.length) for (const [name, page] of Object.entries(SCENES)) yield { what: `scene ${name}`, page, options: { createCanvas, fonts: fontsOf({} as never), images: await sceneImages({ decode: decodeImage, fonts: fontsOf({} as never) }) } };
  const files = names.length ? (await Promise.all(names.map(findDocuments))).flatMap(([file]) => file ?? []) : (await Promise.all(APPS.map((app) => sample(app, Number(values.sample))))).flat().map((file) => ({ ...file, path: join(LAB, 'corpus', file.path) }));
  for (const file of files) {
    try {
      const opened = await readDocument(file), { document } = opened, fonts = fontsOf(document), [page] = await pagesOf(opened, { fonts });
      if (page) yield { what: file.path, page, options: { createCanvas, fonts, images: await loadImages(document.media, imagesIn(page.scene), { fonts, decode: decodeImage }) } };
    } catch (error) { console.log(`not read: ${file.path}: ${String(error).slice(0, 100)}`); }
  }
}

const worst: { readonly strange: number; readonly what: string; readonly ours: Pixels; readonly theirs: Pixels }[] = [];
const sums = new Map<string, number[]>();
for await (const { what, page, options } of pages()) {
  if (page.width * page.height > 4e6) continue;
  const ours = await pixelsOf(await pictureOf(page, { ...options, density: 96 })), said: string[] = [];
  for (const letters of KINDS) {
    const warnings: string[] = [], svg = await pictureOf(page, { ...options, type: 'svg', letters, onWarning: ({ message }) => { warnings.push(message); } });
    said.push(`${letters} ${Math.ceil(svg.length / 1024)} KB${warnings.length ? ` (${warnings.join('; ')})` : ''}`);
    for (const [name, browser] of browsers) {
      const tab = await browser.newPage({ viewport: { width: Math.ceil(page.width * SCALE), height: Math.ceil(page.height * SCALE) } });
      await tab.setContent('<style>body { margin: 0 } img { display: block }</style><img>');
      await tab.evaluate(async (data) => { const image = document.querySelector('img')!; image.src = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml' })); await image.decode(); }, new TextDecoder().decode(svg));
      await tab.waitForTimeout(150);       // Firefox shows the picture before its fonts are there
      const theirs = await pixelsOf(await tab.screenshot()), strange = strangeness(theirs, ours);
      await tab.close();
      const key = `${name} ${letters}`;
      sums.set(key, [...sums.get(key) ?? [], strange]);
      said.push(`${name} ${(strange * 100).toFixed(1)}%`);
      worst.push({ strange, what: `${key} ${what}`, ours, theirs });
    }
  }
  console.log(`${what}: ${said.join(', ')}`);
}
await Promise.all([...browsers.values()].map((browser) => browser.close()));
rmSync(room, { recursive: true, force: true });
for (const [key, all] of sums) console.log(`${key}: ${(100 * all.reduce((sum, one) => sum + one, 0) / all.length).toFixed(2)}% on average, ${all.filter((one) => one > 0.02).length} of ${all.length} above 2%`);

const shown = worst.sort((a, b) => b.strange - a.strange).slice(0, 8), WIDTH = 420, HIGH = 440;
const { canvas: sheet, context } = canvas(3 * WIDTH, Math.max(1, shown.length) * HIGH);
for (const [row, { what, ours, theirs, strange }] of shown.entries()) {
  [ours, theirs, overlay(theirs, ours)].forEach((picture, column) => {
    const { canvas: whole, context: own } = canvas(picture.width, picture.height), image = own.createImageData(picture.width, picture.height), scale = Math.min((WIDTH - 4) / picture.width, (HIGH - 18) / picture.height);
    image.data.set(picture.data);
    own.putImageData(image, 0, 0);
    context.drawImage(whole as never, column * WIDTH, row * HIGH + 14, picture.width * scale, picture.height * scale);
  });
  context.fillStyle = 'black';
  context.font = '11px sans-serif';
  context.fillText(`${(strange * 100).toFixed(1)}% ${what.slice(-120)}`, 2, row * HIGH + 11);
}
writeFileSync(values.out, sheet.toBuffer('image/png'));
