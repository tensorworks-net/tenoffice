// A film of a presentation as the show plays it, from the file itself, with its transitions, animations and times:
//
//   node tools/film.ts deck.pptx film.mp4 [--width 1920] [--fps 60] [--hold 1.5] [--jobs 5] [--from 0] [--to 12]
//   node tools/film.ts deck.pptx sheet.png --stills 0.5,1.2,3          one picture of these moments instead, to look at
//
// Where the show waits for a click, one comes `hold` seconds after all has come to rest. Every process plays the whole show
// and paints a stretch of it, for a show knows how it looks at any moment without having painted those before.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { imagesIn, loadImages, paintScene, type Images } from '../src/core/paint/index.ts';
import { read, type Presentation } from '../src/slides/index.ts';
import { loadPainters } from '../src/slides/layout/index.ts';
import { currentSlide, isSettled, next, paintShow, restsFor, startShow, tick, type ShowState } from '../src/slides/show/index.ts';
import { canvas, decodeImage, fontsOf, paintOptions } from './environment.ts';

export interface FilmOptions {
  readonly width: number;
  readonly fps: number;
  readonly hold: number;
  readonly jobs: number;
  readonly from: number;                   // seconds
  readonly to: number;
}
export const FILM: FilmOptions = { width: 1920, fps: 60, hold: 1.5, jobs: 5, from: 0, to: Infinity };

// The state of the show at each picture, until its last slide is over.
export function* statesOf(deck: Presentation, { fps, hold }: Pick<FilmOptions, 'fps' | 'hold'> = FILM): Generator<ShowState, void, undefined> {
  let state = startShow(deck, 0), rest: number | undefined;
  for (let i = 0; currentSlide(deck, state); i++) {
    const now = i / fps, before = state;
    state = tick(deck, state, now);
    if (state !== before || !isSettled(deck, state, now) || restsFor(deck, state, now) < Infinity) rest = undefined;
    else if (now - (rest ??= now) >= hold) state = next(deck, state, now);
    if (currentSlide(deck, state)) yield state;
  }
}

export async function filmer(deck: Presentation, width: number) {
  const fonts = fontsOf(deck), environment = { fonts, ...await loadPainters(deck) }, scale = width / deck.width, height = 2 * Math.round(deck.height * scale / 2);
  const page = canvas(width, height, '#000'); // the same for all: many of this size are soon more than a computer has room for
  let met: string | undefined;             // the slide of which the parts have been painted once
  const loaded = new Map<string, Images extends ReadonlyMap<string, infer Image> ? Image : never>();
  return {
    height,
    async paint(state: ShowState, now: number) {
      const scene = paintShow(deck, state, now, environment), missing = [...imagesIn(scene)].filter((id) => !loaded.has(id));
      for (const [id, image] of await loadImages(deck.media, missing, { decode: decodeImage, fonts })) loaded.set(id, image);
      const draw = () => {
        page.context.setTransform(scale, 0, 0, scale, 0, 0);
        paintScene(page.context, scene, { ...paintOptions, fonts, images: loaded, moving: true });
        return page.canvas;                // until the next is painted
      };
      // What moves is painted from what is kept of it, and that is so from the third time on: an application has `rehearse` for that.
      if (met !== state.slide) for (let i = 0; i < 2; i++) draw();
      met = state.slide;
      return draw();
    },
  };
}

const ENCODER = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-threads', '1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];

async function run(command: string, args: readonly string[], input?: (write: (data: Uint8Array) => Promise<void>) => Promise<void>): Promise<void> {
  const child = spawn(command, args, { stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'] }), ended = once(child, 'exit');
  if (input) {
    await input(async (data) => { if (!child.stdin!.write(data)) await once(child.stdin!, 'drain'); });
    child.stdin!.end();
  }
  const [code] = await ended;
  if (code !== 0) throw new Error(`${command} ended with ${code}`);
}

// The pictures from `first` up to `end` as a film of its own.
export async function filmPart(deck: Presentation, target: string, first: number, end: number, { width, fps, hold }: FilmOptions): Promise<void> {
  const { paint, height } = await filmer(deck, width);
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-', '-vf', 'scale=out_color_matrix=bt709', ...ENCODER, target], async (write) => {
    let i = 0;
    for (const state of statesOf(deck, { fps, hold })) {
      if (i >= end) break;
      if (i >= first) await write((await paint(state, i / fps)).data());
      i++;
    }
  });
}

export async function film(source: string, target: string, options: FilmOptions = FILM): Promise<{ readonly frames: number }> {
  const deck = await read(await readFile(source)), first = Math.round(options.from * options.fps), all = [...statesOf(deck, options)].length, end = Math.min(all, Math.round(options.to * options.fps));
  const folder = await mkdtemp(join(process.env.FILM_TMP ?? tmpdir(), 'film-')), size = Math.ceil((end - first) / options.jobs);
  try {
    const parts = Array.from({ length: Math.ceil((end - first) / size) }, (_, i) => ({ path: join(folder, `${i}.mp4`), first: first + i * size, end: Math.min(end, first + (i + 1) * size) }));
    await Promise.all(parts.map((part) => run(process.execPath, [import.meta.filename, source, part.path, '--part', `${part.first}:${part.end}`, '--width', String(options.width), '--fps', String(options.fps), '--hold', String(options.hold)])));
    await writeFile(join(folder, 'parts.txt'), parts.map(({ path }) => `file '${path}'\n`).join(''));
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(folder, 'parts.txt'), '-c', 'copy', '-movflags', '+faststart', target]);
  } finally {
    await rm(folder, { recursive: true });
  }
  return { frames: end - first };
}

// Several moments on one picture, three in a row.
export async function stills(source: string, target: string, moments: readonly number[], { width, fps, hold }: FilmOptions = FILM): Promise<void> {
  const deck = await read(await readFile(source)), { paint, height } = await filmer(deck, width), wanted = [...new Set(moments.map((at) => Math.round(at * fps)))].sort((a, b) => a - b);
  const sheet = canvas(width * Math.min(3, wanted.length), height * Math.ceil(wanted.length / 3), '#888');
  let i = 0;
  for (const state of statesOf(deck, { fps, hold })) {
    const at = wanted.indexOf(i);
    if (at >= 0) sheet.canvas.getContext('2d').drawImage(await paint(state, i / fps), (at % 3) * width, Math.floor(at / 3) * height);
    i++;
  }
  await writeFile(target, sheet.canvas.toBuffer('image/png'));
  console.log(`${(i / fps).toFixed(1)} s in all`);
}

if (import.meta.main) {
  const text = { type: 'string' } as const, { values, positionals: [source, target] } = parseArgs({ allowPositionals: true, options: { width: text, fps: text, hold: text, jobs: text, from: text, to: text, part: text, stills: text } });
  if (!source || !target) throw new Error('node tools/film.ts deck.pptx film.mp4');
  const number = (key: keyof FilmOptions): number => (values[key] === undefined ? FILM[key] : Number(values[key]));
  const options: FilmOptions = { width: number('width'), fps: number('fps'), hold: number('hold'), jobs: number('jobs'), from: number('from'), to: number('to') };
  if (values.stills) await stills(source, target, values.stills.split(',').map(Number), options);
  else if (values.part) { const [first, end] = values.part.split(':').map(Number); await filmPart(await read(await readFile(source)), target, first!, end!, options); }
  else {
    const began = performance.now(), { frames } = await film(source, target, options);
    console.log(`${target}: ${frames} pictures, ${(frames / options.fps).toFixed(1)} s, made in ${((performance.now() - began) / 1000).toFixed(0)} s`);
  }
}
