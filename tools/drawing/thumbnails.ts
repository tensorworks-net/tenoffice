// Our first slides beside the pictures that PowerPoint itself saved of them in its files: small ones, but the only word we
// have from it on colors, gradients, effects and WordArt. `./dev long node tools/drawing/thumbnails.ts [part of a path]…
// [--app slides] [--every 1] [--width 300] [--worst 48] [--out ../tmp/thumbnails.jpg]` says how alike they are, the least
// first, and draws so many of these pairs, ours on the left, 24 in a picture: thumbnails.jpg, thumbnails-2.jpg… Programs that
// change a file later leave its thumbnail as it was: what changed.ts finds to be so is listed by itself, or shown with --changed.
// After --minutes 15 it says what it has, a fair sample since the files are in no order, and where to go on: --from 1200.
//
// `--app word` does it with the first pages of documents. There are fewer, but many of them are metafiles, in which every line
// of text stands where Word has put it. `--app ppt` and `doc` do it with the old formats. With `sheets` and `xls` there is only
// something to look at: Excel's pictures show its window with headings and grid, not a page, so how alike they are says nothing.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import { isCfb } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { isZip } from '../../src/core/package/zip.ts';
import { likeness } from '../compare/pictures.ts';
import { toDisplayable } from '../../src/core/image/displayable.ts';
import { canvas } from '../environment.ts';
import { changeOf, writtenLater } from './changed.ts';
import { filesOf, firstPage, isPlain, painted, root, thumbnailOf, withoutFrame } from './pairs.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  app: { type: 'string', default: 'slides' }, every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, minutes: { type: 'string', default: '15' }, width: { type: 'string', default: '300' }, worst: { type: 'string', default: '48' }, changed: { type: 'boolean' }, out: { type: 'string', default: '../tmp/thumbnails.jpg' },
} });
const width = Number(values.width), GAP = 4, LABEL = 14, SHARP = 2, PER_SHEET = 24;

interface Pair {
  readonly name: string;
  readonly like: number;
  readonly change?: string;                // see changed.ts
  readonly isMetafile: boolean;
  readonly picture: Uint8Array;            // not the canvas itself: hundreds of them take too much memory
}

const seen = new Set<string>();            // the corpus has some files several times
async function pairOf(name: string): Promise<Pair | undefined> {
  const data = new Uint8Array(readFileSync(join(root, name))), hash = createHash('sha1').update(data).digest('hex');
  if ((!isZip(data) && !isCfb(data)) || seen.has(hash)) return undefined;
  seen.add(hash);
  const thumbnail = thumbnailOf(data), first = thumbnail && await firstPage(data, name, SHARP * width);
  if (!first) return undefined;
  const { ours, document, page, fonts } = first, shown = await toDisplayable(thumbnail, fonts), metafile = shown && 'scene' in shown ? withoutFrame(shown) : undefined;
  const height = Math.round(ours.height / SHARP), { canvas: picture, context } = canvas(2 * width + GAP, height + LABEL);
  const put = (image: unknown, x: number) => {
    context.drawImage(image as Parameters<typeof context.drawImage>[0], x, LABEL, width, height);
    return context.getImageData(x, LABEL, width, height);
  };
  const size = { width: ours.width, height: ours.height }, scene = [{ type: 'image', image: 'thumbnail', bounds: { x: 0, y: 0, ...size } }] as const;
  const office = metafile ? await painted(metafile, metafile.media, ours.width, fonts) : await painted({ ...size, scene }, { thumbnail }, ours.width, fonts);
  const [here, theirs] = [put(ours, 0), put(office, width + GAP)], isBlank = isPlain(theirs) && !isPlain(here);
  const change = changeOf({ name: basename(name).replace(/\.\w+$/, ''), document, page, isBlank, ...(isZip(data) && { source: Package.read(data), later: writtenLater(data) }), ...(metafile && { picture: metafile.scene }) });
  const like = likeness(here, theirs);
  context.fillStyle = 'black';
  context.font = '11px sans-serif';
  context.fillText(`${basename(name)} ${like.toFixed(3)}`, 0, LABEL - 3);
  context.strokeStyle = '#ccc';
  for (const x of [0, width + GAP]) context.strokeRect(x, LABEL, width, height);
  return { name, like, isMetafile: metafile !== undefined, ...(change && { change }), picture: picture.toBuffer('image/png') };
}

const pairs: Pair[] = [];
const files = filesOf(values.app, names, Number(values.every));
let at = Number(values.from);
for (; at < files.length && performance.now() < Number(values.minutes) * 60e3; at++) {
  const name = files[at]!;
  try {
    const pair = await pairOf(name);
    if (pair) pairs.push(pair);
  } catch (error) { console.log('failed', name, String(error).slice(0, 200)); }
}
const average = (some: readonly Pair[]): string => `${some.length} pairs, on average ${(some.reduce((sum, { like }) => sum + like, 0) / (some.length || 1)).toFixed(3)}`;
const sorted = pairs.toSorted((a, b) => a.like - b.like), changed = sorted.filter(({ change }) => change), same = sorted.filter(({ change }) => !change);
for (const { name, like, change } of changed) console.log(like.toFixed(3), name, `changed: ${change}`);
console.log(`Changed since: ${average(changed)}\n`);
for (const { name, like, isMetafile } of same) console.log(like.toFixed(3), name, isMetafile ? 'metafile' : '');
console.log(average(same));
console.log(`Files ${values.from} to ${at} of ${files.length}`);

// Two pairs beside each other, as many rows as it takes.
async function sheet(some: readonly Pair[], file: string): Promise<void> {
  const shown = await Promise.all(some.map(({ picture }) => loadImage(picture)));
  const rows = shown.flatMap((_, i) => (i % 2 ? [] : [shown.slice(i, i + 2)]));
  const heights = rows.map((row) => Math.max(...row.map(({ height }) => height)) + 2 * GAP);
  const { canvas: all, context } = canvas(4 * width + 6 * GAP, heights.reduce((sum, height) => sum + height, 0));
  let y = 0;
  for (const [i, row] of rows.entries()) {
    row.forEach((picture, column) => context.drawImage(picture as never, column * (2 * width + 5 * GAP), y));
    y += heights[i]!;
  }
  writeFileSync(file, all.toBuffer('image/jpeg'));
}

const worst = (values.changed ? changed : same).slice(0, Number(values.worst));
for (let i = 0; i < worst.length; i += PER_SHEET) await sheet(worst.slice(i, i + PER_SHEET), i ? values.out.replace(/(?=\.\w+$)/, `-${i / PER_SHEET + 1}`) : values.out);
