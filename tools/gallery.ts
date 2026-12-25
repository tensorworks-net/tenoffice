// Draws the scenes of test/scenes.ts with each backend, for looking at: canvas, SVG in Chromium; PDF in Poppler, in MuPDF.
//
//   ./dev long node tools/gallery.ts [scene…]     → ~/tenoffice/tmp/paint/gallery-<scene>.png
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Canvas, type Image, loadImage } from '@napi-rs/canvas';
import { paintScene } from '../src/core/paint/canvas.ts';
import { toPdf } from '../src/core/paint/pdf.ts';
import { toSvg } from '../src/core/paint/svg.ts';
import { sceneImages, SCENES } from '../test/scenes.ts';
import { openBrowser } from './browser.ts';
import { likeness } from './compare/pictures.ts';
import { canvas, decodeImage, fonts, newCanvas, paintOptions } from './environment.ts';

const SCALE = 2;
const out = join(homedir(), 'tenoffice/tmp/paint');
mkdirSync(out, { recursive: true });

const images = await sceneImages({ decode: decodeImage });
const chosen = process.argv.slice(2);
const browser = await openBrowser();
for (const [name, page] of Object.entries(SCENES)) {
  if (chosen.length && !chosen.includes(name)) continue;
  const width = page.width * SCALE, height = page.height * SCALE;
  const { canvas: ours, context } = canvas(width, height);
  context.scale(SCALE, SCALE);
  const start = performance.now();
  paintScene(context, page.scene, { ...paintOptions, images });
  console.log(`${name}: ${(performance.now() - start).toFixed(1)} ms`);

  const svg = toSvg(page, { images, fonts: paintOptions.fonts });
  writeFileSync(join(out, `gallery-${name}.svg`), svg);
  const tab = await browser.newPage({ viewport: { width, height } });
  await tab.setContent(`<body style="margin:0">${svg.replace(/width="\d+pt" height="\d+pt"/, `width="${width}" height="${height}"`)}`);
  const shown = await loadImage(await tab.screenshot());
  await tab.close();

  const pdf = join(out, `gallery-${name}.pdf`);
  writeFileSync(pdf, toPdf([page], { images, fonts, createCanvas: newCanvas, properties: { title: `Gallery: ${name}`, language: 'en' } }));
  const checked = spawnSync('qpdf', ['--check', pdf], { encoding: 'utf8' });
  if (checked.status) console.log(checked.stdout + checked.stderr);
  execFileSync('pdftoppm', ['-png', '-r', String(72 * SCALE), '-singlefile', pdf, join(out, 'poppler')]);
  execFileSync('mutool', ['draw', '-q', '-N', '-r', String(72 * SCALE), '-o', join(out, 'mupdf.png'), pdf]); // Debian's is built without color profiles

  const sheet = canvas(width * 2, height * 2);
  const others = { svg: shown, poppler: await loadImage(join(out, 'poppler.png')), mupdf: await loadImage(join(out, 'mupdf.png')) };
  const pixelsOf = (picture: Canvas | Image) => {
    const copy = canvas(width, height);
    copy.canvas.getContext('2d').drawImage(picture, 0, 0);
    return copy.context.getImageData(0, 0, width, height);
  };
  for (const [i, picture] of [ours, ...Object.values(others)].entries()) sheet.canvas.getContext('2d').drawImage(picture, (i % 2) * width, (i >> 1) * height);
  console.log(`  as alike as ${Object.entries(others).map(([name, picture]) => `${name} ${likeness(pixelsOf(picture), pixelsOf(ours)).toFixed(3)}`).join(', ')}`);
  writeFileSync(join(out, `gallery-${name}.png`), sheet.canvas.toBuffer('image/png'));
}
await browser.close();
