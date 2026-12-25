// Draws every picture of the corpus that browsers cannot show, and measures how much the result looks like LibreOffice's.
//
//   ./dev node test/images.reference.ts                     first, and again when the corpus grows
//   ./dev node test/images.corpus.ts [part of a path…]      a summary, and the worst
//   ./dev node test/images.corpus.ts --sheet [part…]        and a picture of the worst, LibreOffice's on the left
//                                    --again --from=18      of the next ones, without measuring again
import { fork } from 'node:child_process';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { paintScene } from '../src/core/paint/canvas.ts';
import { loadImages, type Images } from '../src/core/paint/images.ts';
import { likeness, type Pixels } from '../tools/compare/pictures.ts';
import { LAB } from '../tools/corpus/source.ts';
import { canvas, decodeImage, fonts, paintOptions } from '../tools/environment.ts';

const root = join(LAB, 'tmp/images');
const flags = process.argv.slice(2).filter((argument) => argument.startsWith('--')), wanted = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
// `--sample=300` takes that many of them, always the same ones: most are named by a hash.
const number = (name: string, otherwise: number): number => Number(flags.find((flag) => flag.startsWith(`--${name}=`))?.split('=')[1] ?? otherwise);
const all = globSync('{media,extra}/{emf,wmf,pct,tif,pcx,tga,eps,bmp,svm}/*', { cwd: root }).filter((file) => !wanted.length || wanted.some((part) => file.includes(part))).sort();
const files = all.filter((_, i) => Math.floor((i * number('sample', all.length)) / all.length) !== Math.floor(((i - 1) * number('sample', all.length)) / all.length));

const store = join(root, `results${wanted.map((part) => `-${part.replace(/\W+/g, '_')}`).join('')}.json`);

interface Result { readonly file: string; readonly score: number; readonly time: number; readonly blocked?: number; readonly items: number; readonly error?: string }

const load = (file: string): Promise<Images> => loadImages({ it: { type: '', data: new Uint8Array(readFileSync(join(root, file))) } }, ['it'], { decode: decodeImage, fonts });

function draw(images: Images, width: number, height: number): ReturnType<typeof canvas> {
  const made = canvas(width, height);
  paintScene(made.context, [{ type: 'image', image: 'it', bounds: { x: 0, y: 0, width, height } }], { ...paintOptions, images });
  return made;
}

const LARGEST = 1000;                      // pixels; what is larger is made smaller first
async function reference(file: string): Promise<Pixels | undefined> {
  const path = join(root, 'reference', file.replace(/\.\w+$/, '.png'));
  if (!existsSync(path)) return undefined;
  const image = await loadImage(path).catch(() => { throw new Error(`${path} is damaged: delete it and render it again`); }), scale = Math.min(1, LARGEST / Math.max(image.width, image.height));
  const { canvas: copy, context } = canvas(Math.round(image.width * scale), Math.round(image.height * scale));
  copy.getContext('2d').drawImage(image, 0, 0, copy.width, copy.height);
  const pixels = context.getImageData(0, 0, copy.width, copy.height);
  return isBlack(pixels) || isBlank(pixels) ? undefined : pixels;
}

// LibreOffice fails at the pictures of itself that Excel leaves in its files.
// And it draws nothing at all where a file is too damaged for it.
const isBlank = ({ data }: Pixels): boolean => data.every((value) => value === 255);
const isBlack = ({ data }: Pixels): boolean => {
  let black = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at]! + data[at + 1]! + data[at + 2]! < 30) black++;
  return black > (data.length / 4) * 0.97;
};

// For how long nothing else had a turn, at worst.
function watch(): () => number {
  let last = performance.now(), longest = 0;
  const turn = (): void => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  };
  const timer = setInterval(turn, 1);
  return () => {
    clearInterval(timer);
    turn();
    return longest;
  };
}

async function measure(file: string): Promise<Result> {
  const theirs = await reference(file), start = performance.now(), blockedFor = watch();
  try {
    const images = await load(file), blocked = blockedFor(), time = performance.now() - start, shown = images.get('it');
    if (!shown) return { file, time, blocked, items: 0, score: theirs ? 0 : -1, error: 'nothing to show' };
    const pixels = theirs && draw(images, theirs.width, theirs.height).context.getImageData(0, 0, theirs.width, theirs.height);
    return { file, time, blocked, items: shown.scene?.length ?? 0, score: pixels ? likeness(pixels, theirs) : -1 };
  } catch (error) {
    return { file, time: 0, items: 0, score: theirs ? 0 : -1, error: (error as Error).stack?.split('\n').slice(0, 3).join(' ') };
  }
}

// The work is shared out to a few processes, which are this script again.
const JOBS = 2, share = Number(process.env.SHARE ?? -1);
if (share >= 0) {
  for (const [i, file] of files.entries()) if (i % JOBS === share) process.send!(await measure(file));
  process.exit();
}
const results: Result[] = flags.includes('--again') ? JSON.parse(readFileSync(store, 'utf8')) : [];
if (!results.length) {
  const children = Array.from({ length: JOBS }, (_, i) => fork(import.meta.filename, process.argv.slice(2), { env: { ...process.env, SHARE: String(i) } }));
  const ended = children.map((child) => new Promise((done, fail) => {
    child.on('message', (result: Result) => results.push(result));
    child.on('exit', (code) => (code ? fail(new Error('A process ended before its work was done')) : done(undefined)));
  }));
  // The queue stops what takes too long: what there is until then is worth something as well.
  const stopped = new Promise((done) => process.once('SIGTERM', () => done(console.log('stopped before the end'))));
  await Promise.race([Promise.all(ended), stopped]);
  for (const child of children) child.kill();
}

const measured = results.filter(({ score }) => score >= 0).sort((a, b) => a.score - b.score);
const show = ({ file, score, time, items, error }: Result) => console.log(score.toFixed(3), file, `${time.toFixed(0)} ms`, items, error ?? '');
measured.slice(0, wanted.length ? 200 : 40).forEach(show);
console.log(`${results.length} files, ${results.length - measured.length} without a reference`);
for (const error of results.filter(({ error }) => error)) show(error);
const most = (by: 'time' | 'blocked') => results.toSorted((a, b) => (b[by] ?? 0) - (a[by] ?? 0)).slice(0, 8).map((result) => `${result.file} ${result[by]?.toFixed(0)} ms`).join(', ');
console.log(`slowest: ${most('time')}\nblocking the page longest: ${most('blocked')}\n${results.filter(({ blocked = 0 }) => blocked > 50).length} block it for more than 50 ms`);
for (const kind of new Set(measured.map(({ file }) => file.split('/')[1]!))) {
  const scores = measured.filter(({ file }) => file.includes(`/${kind}/`)).map(({ score }) => score);
  const above = (least: number) => scores.filter((score) => score >= least).length;
  console.log(kind, scores.length, 'mean', (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(4), '≥0.9:', above(0.9), '≥0.8:', above(0.8), '<0.5:', scores.length - above(0.5));
}
writeFileSync(store, JSON.stringify(results));

if (flags.includes('--sheet')) {
  const from = number('from', 0);
  const COLUMNS = 3, ROWS = 6, WIDTH = 480, HEIGHT = 170;
  const sheet = createCanvas(COLUMNS * WIDTH, ROWS * HEIGHT), context = sheet.getContext('2d');
  context.fillStyle = '#ddd';
  context.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, { file, score }] of measured.slice(from, from + COLUMNS * ROWS).entries()) {
    const x = (i % COLUMNS) * WIDTH, y = Math.floor(i / COLUMNS) * HEIGHT;
    const theirs = (await reference(file))!, scale = Math.min((WIDTH / 2 - 4) / theirs.width, (HEIGHT - 18) / theirs.height);
    const width = Math.max(1, Math.round(theirs.width * scale)), height = Math.max(1, Math.round(theirs.height * scale));
    context.drawImage(await loadImage(join(root, 'reference', file.replace(/\.\w+$/, '.png'))), x, y, width, height);
    context.drawImage(draw(await load(file), width * 2, height * 2).canvas, x + WIDTH / 2, y, width, height);
    context.fillStyle = '#000';
    context.font = '11px Arial';
    context.fillText(`${score.toFixed(2)} ${file.replace(/^(media|extra)\//, '')} ${theirs.width}×${theirs.height}`, x, y + HEIGHT - 4);
  }
  writeFileSync(join(root, 'sheet.png'), sheet.toBuffer('image/png'));
}
