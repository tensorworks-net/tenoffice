// What the likeness of our slides to PowerPoint's own pictures of them is lost on: `./dev small node
// tools/drawing/differences.ts [part of a path]… [--app slides] [--every 1] [--middle 100] [--out ../tmp/differences.json]`.
//
// Each pair of thumbnails.ts is compared three times. As there; then with ours made into a thumbnail as well, as small as
// PowerPoint's and stored as a JPEG of the same quality, so that what is left is our doing; and ours with that thumbnail of
// itself, which is the most that the first number can be. What is lost in the second is told by what our slide has in that
// place, and how much of it has nothing like it a pixel or two to the side. --middle takes so many around the median.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import type { Media } from '../../src/core/document/document.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { isCfb } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { isZip } from '../../src/core/package/zip.ts';
import { itemBounds } from '../../src/core/paint/bounds.ts';
import { rectPath, type Item, type Paint, type Rect, type Scene } from '../../src/core/paint/scene.ts';
import { likeness, losses, type Pixels } from '../compare/pictures.ts';
import { canvas } from '../environment.ts';
import { changeOf, writtenLater } from './changed.ts';
import { filesOf, firstPage, isPlain, painted, root, thumbnailOf, type Drawable } from './pairs.ts';

// What can be in a place, the first of them if it is several.
const KINDS = ['line', 'text', 'text in a twin', 'text in another font', 'effect', 'metafile', 'photograph', 'pattern', 'gradient', 'solid', 'nothing'] as const;
type Kind = typeof KINDS[number];

// Fonts that are drawn for one of Office's here with letters of the same widths but not quite the same shapes.
const TWINS = /^(arial|times new roman|courier new|calibri|cambria|arial narrow|times|helvetica)$/i;

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  app: { type: 'string', default: 'slides' }, every: { type: 'string', default: '1' }, minutes: { type: 'string', default: '15' }, middle: { type: 'string', default: '100' },
  out: { type: 'string', default: join(homedir(), 'tenoffice/tmp/differences.json') },
} });
const WIDTH = 300, SHARP = 2;

const colorOf = (kind: Kind): Paint => ({ type: 'solid', color: [20 * KINDS.indexOf(kind) + 10, 128, 0, 1] });

// The same scene with each thing in the color of its kind: letters as the boxes around them, pictures as theirs.
function byKind(scene: Scene, fonts: Fonts, media: Readonly<Record<string, Media>>): Scene {
  const box = (bounds: Rect, kind: Kind): Item => ({ type: 'path', path: rectPath(bounds), fill: colorOf(kind) });
  return scene.flatMap((item): Item[] => {
    switch (item.type) {
      case 'text': {
        const { x, y, width, font: { family, size } } = item, real = fonts.resolve(family);
        const kind = real.toLowerCase() === family.toLowerCase() ? 'text' : TWINS.test(family) ? 'text in a twin' : 'text in another font';
        return item.fill && item.text.trim() ? [box({ x, y: y - size * 0.8, width, height: size }, kind)] : [];
      }
      case 'image': return [box(item.bounds, /[ew]mf|pict|svg/i.test(media[item.image]?.type ?? '') ? 'metafile' : 'photograph')];
      case 'path': {
        const { path, rule, fill, stroke } = item;
        return [
          ...(fill ? [{ type: 'path', path, ...(rule && { rule }), fill: colorOf(fill.type === 'solid' ? 'solid' : fill.type === 'pattern' ? 'pattern' : 'gradient') } as const] : []),
          ...(stroke ? [{ type: 'path', path, stroke: { ...stroke, paint: colorOf('line') } } as const] : []),
        ];
      }
      case 'group': {
        const { items, transform, clip, clipRule, effects } = item, inside = byKind(items, fonts, media), bounds = effects?.length ? itemBounds(item) : undefined;
        const group: Item = { type: 'group', items: inside, ...(transform && { transform }), ...(clip && { clip }), ...(clipRule && { clipRule }) };
        return bounds ? [box(bounds, 'effect'), group] : [group];
      }
    }
  });
}

// Which kind is in each pixel of a picture half as large. Lines and letters shine two pixels around them, for so far the
// measure blurs them; where there is nothing, what is nearest counts.
function kindsIn({ width, height, data }: Pixels): Uint8Array {
  const across = width >> 1, down = height >> 1, last = KINDS.length - 1, result = new Uint8Array(across * down).fill(last);
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) for (const at of [0, 1, width, width + 1]) {
    const place = 4 * (2 * y * width + 2 * x + at), kind = (data[place]! - 10) / 20;
    if (Number.isInteger(kind) && data[place + 1] === 128 && kind < result[y * across + x]!) result[y * across + x] = kind;
  }
  const spread = result.slice(), TEXT = 3, REACH = 2;
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
    let kind = result[y * across + x]!;
    for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
      const other = result[Math.min(down - 1, Math.max(0, y + dy)) * across + Math.min(across - 1, Math.max(0, x + dx))]!;
      if (other < kind && (other <= TEXT || kind === last)) kind = other;
    }
    spread[y * across + x] = kind;
  }
  return spread;
}

// The quality of a JPEG by its first table of divisors, which most programs make out of the one in the standard.
function qualityOf(data: Uint8Array): number {
  const at = data.findIndex((byte, i) => byte === 0xff && data[i + 1] === 0xdb), STANDARD = 57.6;
  if (at < 0) return 75;
  const scale = 100 * data.subarray(at + 5, at + 69).reduce((sum, value) => sum + value, 0) / 64 / STANDARD;
  return Math.round(Math.min(100, Math.max(1, scale < 100 ? (200 - scale) / 2 : 5000 / scale)));
}

interface Result {
  readonly name: string;
  readonly plain: number;
  readonly fair: number;
  readonly most: number;
  readonly lost: Readonly<Partial<Record<Kind, readonly [lost: number, strange: number]>>>; // shares, of the second comparison
  readonly fonts: readonly string[];       // those that are not here
}

const seen = new Set<string>();
async function measure(name: string): Promise<Result | undefined> {
  const data = new Uint8Array(readFileSync(join(root, name))), hash = createHash('sha1').update(data).digest('hex');
  if ((!isZip(data) && !isCfb(data)) || seen.has(hash)) return undefined;
  seen.add(hash);
  const thumbnail = thumbnailOf(data), first = thumbnail && /jpe?g/i.test(thumbnail.type) ? await firstPage(data, name, SHARP * WIDTH) : undefined;
  if (!thumbnail || !first) return undefined;
  const { ours, document, page, fonts } = first, height = Math.round(ours.height / SHARP), size = { width: ours.width, height: ours.height };
  const { context } = canvas(WIDTH, height);
  const pixels = (image: Drawable): Pixels => {
    context.drawImage(image as unknown as Parameters<typeof context.drawImage>[0], 0, 0, WIDTH, height);
    return context.getImageData(0, 0, WIDTH, height);
  };
  // As thumbnails.ts shows one.
  const shown = async (media: Media): Promise<Pixels> =>
    pixels(await painted({ ...size, scene: [{ type: 'image', image: 'thumbnail', bounds: { x: 0, y: 0, ...size } }] }, { thumbnail: media }, ours.width, fonts));
  const here = pixels(ours), theirs = await shown(thumbnail), { width: across } = await loadImage(thumbnail.data);
  if (changeOf({ name: name.replace(/^.*\/|\.\w+$/g, ''), document, page, isBlank: isPlain(theirs) && !isPlain(here), ...(isZip(data) && { source: Package.read(data), later: writtenLater(data) }) })) return undefined;
  const small = await painted({ ...first.size, scene: page }, document.media, across, fonts, { crisp: true });
  const made = await shown({ type: 'image/jpeg', data: new Uint8Array(small.toBuffer('image/jpeg', qualityOf(thumbnail.data))) });

  const kinds = kindsIn(pixels(await painted({ ...first.size, scene: byKind(page, fonts, document.media) }, {}, WIDTH, fonts)));
  const { lost, strange, all } = losses(made, theirs), sums = new Map<Kind, [number, number]>();
  for (let i = 0; i < lost.length; i++) {
    const kind = KINDS[kinds[i]!]!, sum = sums.get(kind) ?? [0, 0];
    sums.set(kind, [sum[0] + lost[i]! / all, sum[1] + Math.min(lost[i]!, strange[i]!) / all]);
  }
  return { name, plain: likeness(here, theirs), fair: likeness(made, theirs), most: likeness(here, made), lost: Object.fromEntries(sums), fonts: missing(page, fonts) };
}

const missing = (scene: Scene, fonts: Fonts): string[] => [...new Set(scene.flatMap((item): string[] => (item.type === 'group' ? missing(item.items, fonts)
  : item.type === 'text' && fonts.resolve(item.font.family).toLowerCase() !== item.font.family.toLowerCase() && !TWINS.test(item.font.family) ? [item.font.family] : [])))];

const results: Result[] = [];
for (const name of filesOf(values.app, names, Number(values.every))) {
  if (performance.now() > Number(values.minutes) * 60e3) break;
  try {
    const result = await measure(name);
    if (result) results.push(result);
  } catch (error) { console.log('failed', name, String(error).slice(0, 200)); }
}
results.sort((a, b) => a.plain - b.plain);
writeFileSync(values.out, JSON.stringify(results));

const mean = (some: readonly Result[], of: (one: Result) => number): string => (some.reduce((sum, one) => sum + of(one), 0) / (some.length || 1)).toFixed(3);
function tell(title: string, some: readonly Result[]): void {
  console.log(`\n${title}, ${some.length} pairs: alike ${mean(some, ({ plain }) => plain)}; with ours made a thumbnail ${mean(some, ({ fair }) => fair)}; at most ${mean(some, ({ most }) => most)}`);
  for (const kind of KINDS) {
    console.log(`  ${kind.padEnd(22)} lost ${mean(some, ({ lost }) => lost[kind]?.[0] ?? 0)}, not only moved ${mean(some, ({ lost }) => lost[kind]?.[1] ?? 0)}, more than 0.01 in ${some.filter(({ lost }) => (lost[kind]?.[0] ?? 0) > 0.01).length}`);
  }
}
tell('All', results);
const half = Math.floor(Number(values.middle) / 2), from = Math.max(0, (results.length >> 1) - half), middle = results.slice(from, from + 2 * half);
tell('Middle', middle);
for (const { name, plain, fair, most, lost } of middle) {
  const top = Object.entries(lost).toSorted(([, a], [, b]) => b[0] - a[0]).slice(0, 3).map(([kind, [all, strange]]) => `${kind} ${all.toFixed(3)} (${strange.toFixed(3)})`);
  console.log(plain.toFixed(3), fair.toFixed(3), most.toFixed(3), name.replace(/^.*\//, ''), top.join(', '));
}
