// Our first slides beside the pictures that PowerPoint itself saved of them in its files: small ones, but the only word we
// have from it on colors, gradients, effects and WordArt. `./dev long node tools/drawing/thumbnails.ts [part of a path]…
// [--every 1] [--width 300] [--worst 60] [--out ../tmp/thumbnails.jpg]` says how alike they are, the least first, and draws so
// many of these pairs in one picture, ours on the left. A thumbnail may be older than its file: programs that change a file
// later leave it as it was.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import { Package } from '../../src/core/package/opc.ts';
import { textContent } from '../../src/core/package/xml.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import { likeness } from '../compare/pictures.ts';
import { openDocument, pagesOf } from '../documents.ts';
import { canvas, decodeImage, newCanvas } from '../environment.ts';
import { labFonts } from '../lab-fonts.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '1' }, width: { type: 'string', default: '300' }, worst: { type: 'string', default: '60' }, out: { type: 'string', default: '../tmp/thumbnails.jpg' },
} });
const root = join(homedir(), 'tenoffice/corpus'), width = Number(values.width), GAP = 4, LABEL = 14, SHARP = 2;
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // these pictures have Office's lines, not LibreOffice's

type Drawable = ReturnType<typeof canvas>['canvas'];
interface Pair {
  readonly name: string;
  readonly like: number;
  readonly picture: Uint8Array;            // not the canvas itself: hundreds of them take too much memory
}

function thumbnailOf(data: Uint8Array): Uint8Array | undefined {
  const source = Package.read(data), name = source.names.find((part) => /thumbnail\.jpe?g$/i.test(part)), about = source.xml('/docProps/app.xml');
  return name && textContent(about).includes('Microsoft Office PowerPoint') ? source.data(name) : undefined;
}

async function firstSlide(data: Uint8Array, name: string): Promise<Drawable | undefined> {
  const opened = await openDocument(data, name), [page] = await pagesOf(opened, { fonts, fileName: basename(name) });
  if (!page) return undefined;
  const images = await loadImages(opened.document.media, new Set(imagesIn(page.scene)), { decode: decodeImage, fonts });
  const scale = (SHARP * width) / page.width, { canvas: sheet, context } = canvas(SHARP * width, Math.round(scale * page.height));
  context.scale(scale, scale);
  paintScene(context, page.scene, { fonts, createCanvas: newCanvas, images });
  return sheet;
}

async function pairOf(name: string): Promise<Pair | undefined> {
  const data = new Uint8Array(readFileSync(join(root, name))), thumbnail = thumbnailOf(data), ours = thumbnail && await firstSlide(data, name);
  if (!ours) return undefined;
  const height = Math.round(ours.height / SHARP), { canvas: picture, context } = canvas(2 * width + GAP, height + LABEL);
  const put = (image: unknown, x: number) => {
    context.drawImage(image as Parameters<typeof context.drawImage>[0], x, LABEL, width, height);
    return context.getImageData(x, LABEL, width, height);
  };
  const like = likeness(put(ours, 0), put(await loadImage(Buffer.from(thumbnail)), width + GAP));
  context.fillStyle = 'black';
  context.font = '11px sans-serif';
  context.fillText(`${basename(name)} ${like.toFixed(3)}`, 0, LABEL - 3);
  context.strokeStyle = '#ccc';
  for (const x of [0, width + GAP]) context.strokeRect(x, LABEL, width, height);
  return { name, like, picture: picture.toBuffer('image/png') };
}

const pairs: Pair[] = [];
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.(pptx|potx|ppsx|pptm)$/i.test(name) && (!names.length || names.some((some) => name.includes(some))))
  .sort().filter((_, i) => i % Number(values.every) === 0);
for (const name of files) {
  try {
    const pair = await pairOf(name);
    if (pair) pairs.push(pair);
  } catch (error) { console.log('failed', name, String(error).slice(0, 200)); }
}
pairs.sort((a, b) => a.like - b.like);
for (const { name, like } of pairs) console.log(like.toFixed(3), name);
console.log(`${pairs.length} pairs, on average ${(pairs.reduce((sum, { like }) => sum + like, 0) / (pairs.length || 1)).toFixed(3)}`);

// Two pairs beside each other, as many rows as it takes.
const shown = await Promise.all(pairs.slice(0, Number(values.worst)).map(({ picture }) => loadImage(picture)));
const rows = shown.flatMap((_, i) => (i % 2 ? [] : [shown.slice(i, i + 2)]));
const heights = rows.map((row) => Math.max(...row.map(({ height }) => height)) + 2 * GAP);
const { canvas: all, context } = canvas(4 * width + 6 * GAP, heights.reduce((sum, height) => sum + height, 0));
let y = 0;
for (const [i, row] of rows.entries()) {
  row.forEach((picture, column) => context.drawImage(picture as never, column * (2 * width + 5 * GAP), y));
  y += heights[i]!;
}
writeFileSync(values.out, all.toBuffer('image/jpeg'));
