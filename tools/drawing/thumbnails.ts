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
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import type { Media } from '../../src/core/document/document.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { isCfb, readCfb, readStream } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { textContent } from '../../src/core/package/xml.ts';
import { isZip } from '../../src/core/package/zip.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import type { Page } from '../../src/core/paint/scene.ts';
import { likeness } from '../compare/pictures.ts';
import { openDocument, pagesOf } from '../documents.ts';
import { toDisplayable } from '../../src/core/image/displayable.ts';
import { canvas, decodeImage, newCanvas } from '../environment.ts';
import { labFonts } from '../lab-fonts.ts';
import { changeOf, writtenLater } from './changed.ts';
import { fontsFor } from '../../src/core/fonts/index.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  app: { type: 'string', default: 'slides' }, every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, minutes: { type: 'string', default: '15' }, width: { type: 'string', default: '300' }, worst: { type: 'string', default: '48' }, changed: { type: 'boolean' }, out: { type: 'string', default: '../tmp/thumbnails.jpg' },
} });
const root = join(homedir(), 'tenoffice/corpus'), width = Number(values.width), GAP = 4, LABEL = 14, SHARP = 2, PER_SHEET = 24;
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes: {} }); // these pictures have Office's lines and fonts, not LibreOffice's

type Drawable = ReturnType<typeof canvas>['canvas'];
interface Pair {
  readonly name: string;
  readonly like: number;
  readonly change?: string;                // see changed.ts
  readonly isMetafile: boolean;
  readonly picture: Uint8Array;            // not the canvas itself: hundreds of them take too much memory
}

const FILES: Readonly<Record<string, RegExp>> = {
  slides: /\.(pptx|potx|ppsx|pptm)$/i, word: /\.(docx|dotx|docm|dotm)$/i, sheets: /\.(xlsx|xltx|xlsm|xltm|xlsb)$/i,
  ppt: /\.(ppt|pps|pot)$/i, doc: /\.(doc|dot)$/i, xls: /\.(xls|xlt)$/i,
};
const OFFICE = /Microsoft (Office |Macintosh )?(PowerPoint|Word|Excel)/;

function thumbnailOf(data: Uint8Array): Media | undefined {
  if (isCfb(data)) return oldThumbnail(readStream(readCfb(data), '\x05SummaryInformation'));
  const source = Package.read(data), name = source.names.find((part) => /thumbnail\.(jpe?g|[ew]mf)$/i.test(part)), picture = name && source.data(name);
  return picture && OFFICE.test(textContent(source.xml('/docProps/app.xml'))) ? { type: source.type(name), data: picture } : undefined;
}

// Property 17 of the summary (MS-OLEPS): a type (71), the size, -1 for a format of the Windows clipboard, and 3 for a
// METAFILEPICT with its metafile. That has its size before it, which a file of its own has in a header.
function oldThumbnail(summary: Uint8Array | undefined): Media | undefined {
  if (!summary || summary.length < 56) return undefined;
  const view = new DataView(summary.buffer, summary.byteOffset, summary.byteLength), set = view.getUint32(44, true), count = Math.min(100, view.getUint32(set + 4, true));
  for (let i = 0; i < count; i++) {
    if (view.getUint32(set + 8 + i * 8, true) !== 17) continue;
    const at = set + view.getUint32(set + 12 + i * 8, true);
    if (view.getUint32(at, true) !== 71 || view.getInt32(at + 8, true) !== -1 || view.getUint32(at + 12, true) !== 3) return undefined;
    const size = view.getUint32(at + 4, true) - 8, header = new DataView(new ArrayBuffer(22));
    header.setUint32(0, 0x9ac6cdd7, true);
    header.setInt16(10, view.getInt16(at + 18, true), true);
    header.setInt16(12, view.getInt16(at + 20, true), true);
    header.setUint16(14, 2540, true);
    let sum = 0;
    for (let k = 0; k < 20; k += 2) sum ^= header.getUint16(k, true);
    header.setUint16(20, sum, true);
    return { type: 'image/x-wmf', data: new Uint8Array([...new Uint8Array(header.buffer), ...summary.subarray(at + 24, at + 16 + size)]) };
  }
  return undefined;
}

async function firstPage(data: Uint8Array, name: string) {
  const { document: whole, ...opened } = await openDocument(data, name), document = opened.app === 'word' ? { ...whole, background: undefined, backgroundFill: undefined } as typeof whole : whole; // Word leaves it out
  const own = fontsFor(document, fonts), [page] = await pagesOf({ document, ...opened }, { fonts: own, fileName: basename(name) });
  return page && { document, page: page.scene, ours: await painted(page, document.media, SHARP * width, own) };
}

async function painted({ width, height, scene }: Page, media: Readonly<Record<string, Media>>, across: number, own: Fonts = fonts): Promise<Drawable> {
  const images = await loadImages(media, new Set(imagesIn(scene)), { decode: decodeImage, fonts: own });
  const scale = across / width, { canvas: sheet, context } = canvas(across, Math.round(scale * height));
  context.scale(scale, scale);
  paintScene(context, scene, { fonts: own, createCanvas: newCanvas, images });
  return sheet;
}

// Whether it has one color all over, but for the frame that some programs draw around it.
function isPlain({ width: across, height, data }: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }): boolean {
  const FRAME = 4, middle = 4 * (across * (height >> 1) + (across >> 1));
  for (let y = FRAME; y < height - FRAME; y++) for (let x = FRAME; x < across - FRAME; x++) {
    for (let k = 0; k < 3; k++) if (Math.abs(data[4 * (across * y + x) + k]! - data[middle + k]!) > 24) return false;
  }
  return true;
}

const seen = new Set<string>();            // the corpus has some files several times
async function pairOf(name: string): Promise<Pair | undefined> {
  const data = new Uint8Array(readFileSync(join(root, name))), hash = createHash('sha1').update(data).digest('hex');
  if ((!isZip(data) && !isCfb(data)) || seen.has(hash)) return undefined;
  seen.add(hash);
  const thumbnail = thumbnailOf(data), first = thumbnail && await firstPage(data, name);
  if (!first) return undefined;
  const { ours, document, page } = first, shown = await toDisplayable(thumbnail, fonts), metafile = shown && 'scene' in shown ? shown.scene : undefined;
  const height = Math.round(ours.height / SHARP), { canvas: picture, context } = canvas(2 * width + GAP, height + LABEL);
  const put = (image: unknown, x: number) => {
    context.drawImage(image as Parameters<typeof context.drawImage>[0], x, LABEL, width, height);
    return context.getImageData(x, LABEL, width, height);
  };
  const size = { width: ours.width, height: ours.height }, scene = [{ type: 'image', image: 'thumbnail', bounds: { x: 0, y: 0, ...size } }] as const;
  const [here, theirs] = [put(ours, 0), put(await painted({ ...size, scene }, { thumbnail }, ours.width), width + GAP)], isBlank = isPlain(theirs) && !isPlain(here);
  const change = changeOf({ name: basename(name).replace(/\.\w+$/, ''), document, page, isBlank, ...(isZip(data) && { source: Package.read(data), later: writtenLater(data) }), ...(metafile && { picture: metafile }) });
  const like = likeness(here, theirs);
  context.fillStyle = 'black';
  context.font = '11px sans-serif';
  context.fillText(`${basename(name)} ${like.toFixed(3)}`, 0, LABEL - 3);
  context.strokeStyle = '#ccc';
  for (const x of [0, width + GAP]) context.strokeRect(x, LABEL, width, height);
  return { name, like, isMetafile: metafile !== undefined, ...(change && { change }), picture: picture.toBuffer('image/png') };
}

const mixed = (name: string): string => createHash('sha1').update(name).digest('hex');
const pairs: Pair[] = [];
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => FILES[values.app]?.test(name) && (!names.length || names.some((some) => name.includes(some))))
  .toSorted((a, b) => (mixed(a) < mixed(b) ? -1 : 1)).filter((_, i) => i % Number(values.every) === 0);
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
