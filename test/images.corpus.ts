// Plays every metafile found in the corpus and measures how much the result looks like LibreOffice's.
//
//   ./dev node test/images.corpus.ts [part of a path…]      a summary, and the worst
//   ./dev node test/images.corpus.ts --sheet [part…]        and a picture of the worst, LibreOffice's on the left
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { isEmf, playEmf } from '../src/core/image/emf.ts';
import { playWmf } from '../src/core/image/wmf.ts';
import type { Picture } from '../src/core/image/recorder.ts';
import { paintScene } from '../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../src/core/paint/images.ts';
import { likeness, type Pixels } from '../tools/compare/pictures.ts';
import { LAB } from '../tools/corpus/source.ts';
import { canvas, decodeImage, fonts, paintOptions } from '../tools/environment.ts';

const root = join(LAB, 'tmp/images');
const flags = process.argv.slice(2).filter((argument) => argument.startsWith('--')), wanted = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
const files = globSync('{media,extra}/{emf,wmf}/*', { cwd: root }).filter((file) => !wanted.length || wanted.some((part) => file.includes(part))).sort();

interface Result { readonly file: string; readonly score: number; readonly time: number; readonly items: number; readonly error?: string }

async function draw(picture: Picture, width: number, height: number): Promise<Pixels> {
  const { canvas: sheet, context } = canvas(width, height);
  const images = await loadImages(picture.media, imagesIn(picture.scene), decodeImage);
  context.scale(width / picture.width, height / picture.height);
  paintScene(context, picture.scene, { ...paintOptions, images });
  return context.getImageData(0, 0, sheet.width, sheet.height);
}

async function reference(file: string): Promise<Pixels | undefined> {
  const path = join(root, 'lo', file.replace(/\.\w+$/, '.png'));
  if (!existsSync(path)) return undefined;
  const image = await loadImage(path);
  const { canvas: copy, context } = canvas(image.width, image.height);
  copy.getContext('2d').drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

const play = (data: Uint8Array): Picture => (isEmf(data) ? playEmf(data, fonts) : playWmf(data, fonts));

const results: Result[] = [];
for (const file of files) {
  const theirs = await reference(file), start = performance.now();
  try {
    const picture = play(new Uint8Array(readFileSync(join(root, file)))), time = performance.now() - start;
    const ours = theirs && await draw(picture, theirs.width, theirs.height);
    results.push({ file, time, items: picture.scene.length, score: ours ? likeness(ours, theirs) : -1 });
  } catch (error) {
    results.push({ file, time: 0, items: 0, score: theirs ? 0 : -1, error: (error as Error).stack?.split('\n').slice(0, 3).join(' ') });
  }
}

const measured = results.filter(({ score }) => score >= 0).sort((a, b) => a.score - b.score);
const show = ({ file, score, time, items, error }: Result) => console.log(score.toFixed(3), file, `${time.toFixed(0)} ms`, items, error ?? '');
measured.slice(0, wanted.length ? 200 : 40).forEach(show);
console.log(`${results.length} files, ${results.length - measured.length} without a reference`);
for (const error of results.filter(({ error }) => error)) show(error);
const slowest = results.toSorted((a, b) => b.time - a.time).slice(0, 5);
console.log('slowest:', slowest.map(({ file, time }) => `${file} ${time.toFixed(0)} ms`).join(', '));
for (const kind of ['emf', 'wmf']) {
  const scores = measured.filter(({ file }) => file.endsWith(kind)).map(({ score }) => score);
  const above = (least: number) => scores.filter((score) => score >= least).length;
  console.log(kind, scores.length, 'mean', (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(4), '≥0.9:', above(0.9), '≥0.8:', above(0.8), '<0.5:', scores.length - above(0.5));
}
writeFileSync(join(root, 'results.json'), JSON.stringify(results));

if (flags.includes('--sheet')) {
  const from = Number(flags.find((flag) => flag.startsWith('--from='))?.slice(7) ?? 0);
  const COLUMNS = 3, ROWS = 6, WIDTH = 480, HEIGHT = 170;
  const sheet = createCanvas(COLUMNS * WIDTH, ROWS * HEIGHT), context = sheet.getContext('2d');
  context.fillStyle = '#ddd';
  context.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, { file, score }] of measured.slice(from, from + COLUMNS * ROWS).entries()) {
    const x = (i % COLUMNS) * WIDTH, y = Math.floor(i / COLUMNS) * HEIGHT;
    const theirs = (await reference(file))!, scale = Math.min((WIDTH / 2 - 4) / theirs.width, (HEIGHT - 18) / theirs.height);
    const width = Math.max(1, Math.round(theirs.width * scale)), height = Math.max(1, Math.round(theirs.height * scale));
    context.drawImage(await loadImage(join(root, 'lo', file.replace(/\.\w+$/, '.png'))), x, y, width, height);
    try {
      const picture = play(new Uint8Array(readFileSync(join(root, file))));
      const { canvas: ours, context: inner } = canvas(width * 2, height * 2);
      const images = await loadImages(picture.media, imagesIn(picture.scene), decodeImage);
      inner.scale((width * 2) / picture.width, (height * 2) / picture.height);
      paintScene(inner, picture.scene, { ...paintOptions, images });
      context.drawImage(ours, x + WIDTH / 2, y, width, height);
    } catch { /* it is in the list */ }
    context.fillStyle = '#000';
    context.font = '11px Arial';
    context.fillText(`${score.toFixed(2)} ${file.replace(/^(media|extra)\//, '')} ${theirs.width}×${theirs.height}`, x, y + HEIGHT - 4);
  }
  writeFileSync(join(root, 'sheet.png'), sheet.toBuffer('image/png'));
}
void basename;
