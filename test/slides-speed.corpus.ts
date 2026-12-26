// How long presentations take: `./dev node test/slides-speed.corpus.ts [part of a path] [--every 10] [--largest 200] [--most 20]`.
// Opening one, showing its first slide, all of them, and saving; the slowest of each. In processor time, for the servers are
// never idle. What it has when its time is up it says.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import * as formats from '../src/slides/pptx/index.ts';
import { loadPainters, paintSlide } from '../src/slides/layout/index.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every, largest, most }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, largest: { type: 'string', default: 'Infinity' }, most: { type: 'string', default: '20' } } });
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted)).filter((_, i) => i % Number(every) === 0)
  .sort((a, b) => b.size - a.size).slice(0, Number(largest)), fonts = labFonts();

type Part = 'open' | 'first slide' | 'all slides' | 'save';
const taken = new Map<Part, { readonly time: number; readonly path: string; readonly slides: number }[]>();
let files = 0, slides = 0, stopped = false;
process.on('SIGTERM', () => { stopped = true; });

async function timed<T>(part: Part, path: string, run: () => T | Promise<T>, count = 0): Promise<T> {
  const start = process.cpuUsage(), result = await run(), { user, system } = process.cpuUsage(start), all = taken.get(part) ?? [];
  taken.set(part, [...all, { time: (user + system) / 1000, path, slides: count }].sort((a, b) => b.time - a.time));
  return result;
}

for (const { path, format } of documents) {
  await setImmediate(); // or the signal would not get through
  if (stopped) break;
  files++;
  const { read, write } = formats[format as keyof typeof formats], file = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
  try {
    const presentation = await timed('open', path, () => read!(file)), count = presentation.slides.length;
    slides += count;
    const environment = { fonts, ...await loadPainters(presentation) };
    await timed('first slide', path, () => presentation.slides.slice(0, 1).map((slide) => paintSlide(presentation, slide, environment)), count);
    await timed('all slides', path, () => presentation.slides.map((slide) => paintSlide(presentation, slide, environment)), count);
    await timed('save', path, () => write!(presentation), count);
  } catch { /* the other scripts say what cannot be read */ }
}

console.log(`${files} of ${documents.length} files, ${slides} slides`);
for (const [part, all] of taken) {
  const at = (share: number): number => Math.round(all[Math.floor(all.length * (1 - share))]?.time ?? 0);
  console.log(`\n${part}: half within ${at(0.5)} ms, 99 of 100 within ${at(0.99)} ms`);
  for (const { time, path, slides: count } of all.slice(0, Number(most))) console.log(`  ${Math.round(time)} ms  ${path}${count ? `, ${count} slides` : ''}`);
}
