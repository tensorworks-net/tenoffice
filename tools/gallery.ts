// Draws the scenes of test/scenes.ts with each backend, side by side, for looking at.
//
//   ./dev node tools/gallery.ts [scene…]     → ~/tenoffice/tmp/paint/gallery-<scene>.png
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { paintScene } from '../src/core/paint/canvas.ts';
import { toSvg } from '../src/core/paint/svg.ts';
import type { Images, LoadedImage } from '../src/core/paint/images.ts';
import { DRAWING, SCENES } from '../test/scenes.ts';
import { openBrowser } from './browser.ts';
import { canvas, decodeImage, paintOptions } from './environment.ts';

const SCALE = 2;
const out = join(homedir(), 'tenoffice/tmp/paint');
mkdirSync(out, { recursive: true });

async function drawn(width: number, height: number, draw: (x: number, y: number) => string): Promise<LoadedImage> {
  const canvas = createCanvas(width, height), context = canvas.getContext('2d');
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { context.fillStyle = draw(x, y); context.fillRect(x, y, 1, 1); }
  const data = canvas.toBuffer('image/png');
  return { width, height, media: { type: 'image/png', data }, source: await decodeImage(data, 'image/png') };
}
const images: Images = new Map<string, LoadedImage>([
  ['photo', await drawn(160, 120, (x, y) => (Math.hypot(x - 50, y - 50) < 30 ? '#f00' : `rgb(${x + 60}, ${255 - y}, ${(x ^ y) & 255})`))],
  ['small', await drawn(8, 6, (x, y) => ((x + y) % 2 ? '#fff' : '#147'))],
  ['drawing', { width: 100, height: 75, scene: DRAWING, media: { type: 'image/x-emf', data: new Uint8Array() } }],
]);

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

  const sheet = canvas(width * 2, height);
  sheet.canvas.getContext('2d').drawImage(ours, 0, 0);
  sheet.canvas.getContext('2d').drawImage(shown, width, 0);
  writeFileSync(join(out, `gallery-${name}.png`), sheet.canvas.toBuffer('image/png'));
}
await browser.close();
