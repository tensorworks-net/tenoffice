// What it costs that we do not have the fonts of Office, and what would stand in for them best: our slides against the
// pictures that PowerPoint put into the same files (tools/drawing/pairs.ts), where there is text in such a font.
//
//   ./dev small node tools/fonts/stand-ins.ts                                      which fonts cost most
//   ./dev small node tools/fonts/stand-ins.ts 'Corbel=Lato|Carlito' 'Tw Cen MT=…'      which of these would cost least
//
// A cost is the share of the ink of a slide that is not as in PowerPoint's picture, near the text in that font. Ours is made
// as small first, and as poor. What a font costs in any case, for text is never quite in the same place, tell the ones we have.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import type { FileFonts } from '../../src/core/fonts/files/index.ts';
import { isCfb } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { isZip } from '../../src/core/package/zip.ts';
import { rectPath, type Item, type Page, type Scene } from '../../src/core/paint/scene.ts';
import { likeness, losses, type Pixels } from '../compare/pictures.ts';
import { openDocument, pagesOf } from '../documents.ts';
import { changeOf, writtenLater } from '../drawing/changed.ts';
import { asThumbnail, filesOf, isPlain, officePicture, painted, root, thumbnailOf, type Drawable } from '../drawing/pairs.ts';
import { canvas, fontsOf } from '../environment.ts';
import { labFonts } from '../lab-fonts.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '1' }, minutes: { type: 'string', default: '17' }, show: { type: 'string', default: '40' }, only: { type: 'string', multiple: true },
} });
const WIDTH = 300, SHARP = 2, REACH = 2, LARGE = 3e6;

const fontsWith = (substitutes: Readonly<Record<string, readonly string[]>> = {}): FileFonts => labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes });
const usual = fontsWith();
// By family in small letters, what is to be tried for it.
const trials = new Map(positionals.map((each) => {
  const [family, others] = each.split('=') as [string, string];
  return [family.toLowerCase(), others.split('|').map((name) => ({ name, fonts: fontsWith({ [family.toLowerCase()]: name.split('+') }) }))] as const;
}));

interface Cost { sum: number; readonly slides: Map<string, number>; readonly shownIn: string }
const costs = new Map<string, Cost>();
const tried = new Map<string, Map<string, number[]>>();
let slides = 0, everything = 0, alike = 0;

const familiesIn = (scene: Scene): string[] => [...new Set(scene.flatMap((item): string[] => (item.type === 'group' ? familiesIn(item.items)
  : item.type === 'text' && item.text.trim() ? [item.font.family] : [])))];

// A box for each text, in a color that says which of the families it is in.
const boxes = (scene: Scene, families: readonly string[]): Scene => scene.flatMap((item): Item[] => {
  if (item.type === 'group') return [{ type: 'group', items: boxes(item.items, families), ...(item.transform && { transform: item.transform }), ...(item.clip && { clip: item.clip }) }];
  if (item.type !== 'text' || !item.text.trim()) return [];
  const { x, y, width, font: { family, size } } = item;
  return [{ type: 'path', path: rectPath({ x, y: y - size * 0.8, width, height: size }), fill: { type: 'solid', color: [10 * families.indexOf(family) + 5, 128, 0, 1] } }];
});

// The family of each pixel of a picture half as large, or -1. Text shines a little around it, for so far the measure blurs it.
function placesOf({ width, height, data }: Pixels): Int8Array {
  const across = width >> 1, down = height >> 1, result = new Int8Array(across * down).fill(-1);
  for (let y = 0; y < 2 * down; y++) for (let x = 0; x < 2 * across; x++) {
    const at = 4 * (y * width + x), family = (data[at]! - 5) / 10;
    if (data[at + 1] === 128 && Number.isInteger(family)) result[(y >> 1) * across + (x >> 1)] = family;
  }
  const spread = result.slice();
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) if (result[y * across + x]! < 0) {
    for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
      const other = result[Math.min(down - 1, Math.max(0, y + dy)) * across + Math.min(across - 1, Math.max(0, x + dx))]!;
      if (other >= 0) spread[y * across + x] = other;
    }
  }
  return spread;
}

const seen = new Set<string>();
const isNew = (data: Uint8Array): boolean => {
  const hash = createHash('sha1').update(data).digest('hex');
  return !seen.has(hash) && !!seen.add(hash);
};

// Whether its design or its first slide names one of the fonts to be tried: much faster than to lay it out.
function mayHave(data: Uint8Array): boolean {
  const source = Package.read(data), parts = source.names.filter((part) => /\/(theme\d*|slides\/slide1|slideMaster\d*|slideLayout\d*)\.xml$/.test(part));
  const text = parts.map((part) => new TextDecoder().decode(source.data(part))).join('').toLowerCase();
  return [...trials.keys()].some((family) => text.includes(`typeface="${family}"`));
}

async function measure(name: string): Promise<void> {
  if (statSync(join(root, name)).size > LARGE) return;
  const data = new Uint8Array(readFileSync(join(root, name)));
  if ((!isZip(data) && !isCfb(data)) || !isNew(data)) return;
  const thumbnail = thumbnailOf(data);
  if (!thumbnail || !isNew(thumbnail.data) || (trials.size && !mayHave(data))) return;
  const { document, ...opened } = await openDocument(data, name);
  const drawn = async (fonts: FileFonts): Promise<readonly [Page, ReturnType<typeof fontsOf>] | undefined> => {
    const own = fontsOf(document, fonts), [page] = await pagesOf({ document, ...opened }, { fonts: own, fileName: basename(name) });
    return page && [page, own];
  };
  const first = await drawn(usual);
  if (!first) return;
  const [page, own] = first, families = familiesIn(page.scene), missing = families.filter((family) => own.resolve(family).toLowerCase() !== family.toLowerCase());
  if (trials.size && !missing.some((family) => trials.has(family.toLowerCase()))) return;

  const ours = await painted(page, document.media, SHARP * WIDTH, own), height = Math.round(ours.height / SHARP), { context } = canvas(WIDTH, height);
  const pixels = (image: Drawable): Pixels => {
    context.drawImage(image as unknown as Parameters<typeof context.drawImage>[0], 0, 0, WIDTH, height);
    return context.getImageData(0, 0, WIDTH, height);
  };
  const office = await officePicture(thumbnail, ours, own, 'slides'), here = pixels(ours), theirs = pixels(office.picture);
  const isBlank = isPlain(theirs) && !isPlain(here), about = isZip(data) && { source: Package.read(data), later: writtenLater(data) };
  if (office.scene || changeOf({ name: basename(name).replace(/\.\w+$/, ''), document, page: page.scene, isBlank, ...about })) return;

  const image = await loadImage(thumbnail.data);
  const lossesOf = async ([drawing, fonts]: NonNullable<Awaited<ReturnType<typeof drawn>>>): Promise<[byFamily: number[], likeness: number, rest: number]> => {
    const small = pixels((await officePicture(await asThumbnail(drawing, document.media, fonts, image, 85), ours, fonts, 'slides')).picture);
    const { lost, all } = losses(small, theirs), blank = canvas(WIDTH, height);
    blank.context.fillStyle = 'white';
    blank.context.fillRect(0, 0, WIDTH, height);
    const places = placesOf(pixels(await painted({ ...drawing, scene: boxes(drawing.scene, families) }, {}, WIDTH, fonts))), sums = families.map(() => 0);
    let rest = 0;
    for (const [i, value] of lost.entries()) if (places[i]! >= 0) sums[places[i]!]! += value / all; else rest += value / all;
    return [sums, likeness(small, theirs), rest];
  };
  const [before, like] = await lossesOf(first);
  slides++;
  alike += like;
  for (const [i, family] of families.entries()) {
    const key = family.toLowerCase(), cost = costs.get(key) ?? { sum: 0, slides: new Map<string, number>(), shownIn: own.resolve(family) };
    costs.set(key, cost);
    cost.sum += before[i]!;
    cost.slides.set(name, before[i]!);
    everything += before[i]!;
    for (const { name: other, fonts } of missing.includes(family) ? trials.get(key) ?? [] : []) {
      const again = await drawn(fonts);
      if (!again) continue;
      const all = tried.get(key) ?? new Map<string, number[]>(), results = all.get(other) ?? [], [, better] = await lossesOf(again);
      tried.set(key, all.set(other, results));
      results.push(better - like);           // of the whole slide: what moves in the one place may be seen in another
    }
  }
}

const start = performance.now();
for (const name of values.only ?? filesOf('slides', [], Number(values.every))) {
  if (performance.now() - start > Number(values.minutes) * 60e3) { console.log('stopped for want of time'); break; }
  try { await measure(name); } catch (error) { console.log('failed', name, String(error).slice(0, 160)); }
}

const mean = (list: readonly number[]): number => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);
console.log(`${slides} slides, alike ${(alike / slides).toFixed(3)}, lost near text ${(everything / slides).toFixed(4)} of each`);
if (!trials.size) {
  console.log('  of all slides  where it is  slides  family → shown in');
  for (const [family, { sum, slides: on, shownIn }] of [...costs].toSorted(([, a], [, b]) => b.sum - a.sum).slice(0, Number(values.show))) {
    const isHere = family === shownIn.toLowerCase(), [worst] = [...on].toSorted(([, a], [, b]) => b - a);
    console.log(`  ${(sum / slides).toFixed(5)}        ${(sum / on.size).toFixed(3)}        ${String(on.size).padStart(4)}    ${family}${isHere ? '' : ` → ${shownIn}`}   ${worst?.[0]}`);
  }
}
for (const [family, others] of tried) {
  console.log(`${family}, now ${costs.get(family)?.shownIn}: more alike by`);
  for (const [other, gains] of [...others].toSorted(([, a], [, b]) => mean(b) - mean(a))) {
    console.log(`  ${mean(gains).toFixed(4).padStart(8)}  ${other}, better on ${gains.filter((gain) => gain > 0.002).length} and worse on ${gains.filter((gain) => gain < -0.002).length} of ${gains.length}`);
  }
}
