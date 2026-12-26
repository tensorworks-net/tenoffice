// Documents with the picture that Office itself put in of their first page or slide, and ours of the same, for the tools
// that compare the two.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import type { Media } from '../../src/core/document/document.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { toDisplayable } from '../../src/core/image/displayable.ts';
import { isCfb, readCfb, readStream } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { textContent } from '../../src/core/package/xml.ts';
import { paintScene, type PaintOptions } from '../../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import type { Page, Scene } from '../../src/core/paint/scene.ts';
import { openDocument, pagesOf } from '../documents.ts';
import { canvas, decodeImage, fontsOf, newCanvas } from '../environment.ts';
import { labFonts } from '../lab-fonts.ts';

export const root = join(homedir(), 'tenoffice/corpus');
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes: {} }); // these pictures have Office's lines and fonts, not LibreOffice's

export type Drawable = ReturnType<typeof canvas>['canvas'];

const FILES: Readonly<Record<string, RegExp>> = {
  slides: /\.(pptx|potx|ppsx|pptm)$/i, word: /\.(docx|dotx|docm|dotm)$/i, sheets: /\.(xlsx|xltx|xlsm|xltm|xlsb)$/i,
  ppt: /\.(ppt|pps|pot)$/i, doc: /\.(doc|dot)$/i, xls: /\.(xls|xlt)$/i,
};
const OFFICE = /Microsoft (Office |Macintosh )?(PowerPoint|Word|Excel)/;

export function thumbnailOf(data: Uint8Array): Media | undefined {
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

const mixed = (name: string): string => createHash('sha1').update(name).digest('hex');

// Those of an application whose path has one of the parts, in no order but always the same.
export const filesOf = (app: string, parts: readonly string[] = [], every = 1): string[] => readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => FILES[app]?.test(name) && (!parts.length || parts.some((part) => name.includes(part))))
  .toSorted((a, b) => (mixed(a) < mixed(b) ? -1 : 1)).filter((_, i) => i % every === 0);

export async function firstPage(data: Uint8Array, name: string, across: number) {
  const { document: whole, ...opened } = await openDocument(data, name), document = opened.app === 'word' ? { ...whole, background: undefined, backgroundFill: undefined } as typeof whole : whole; // Word leaves it out
  const own = fontsOf(document, fonts), [page] = await pagesOf({ document, ...opened }, { fonts: own, fileName: basename(name) });
  return page && { document, page: page.scene, size: { width: page.width, height: page.height }, fonts: own, ours: await painted(page, document.media, across, own) };
}

export async function painted({ width, height, scene }: Page, media: Readonly<Record<string, Media>>, across: number, own: Fonts = fonts, more: PaintOptions = {}): Promise<Drawable> {
  const images = await loadImages(media, new Set(imagesIn(scene)), { decode: decodeImage, fonts: own });
  const scale = across / width, { canvas: sheet, context } = canvas(across, Math.round(scale * height));
  context.scale(scale, scale);
  paintScene(context, scene, { fonts: own, createCanvas: newCanvas, images, ...more });
  return sheet;
}

// Whether it has one color all over, but for the frame that some programs draw around it.
export function isPlain({ width: across, height, data }: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }): boolean {
  const FRAME = 4, middle = 4 * (across * (height >> 1) + (across >> 1));
  for (let y = FRAME; y < height - FRAME; y++) for (let x = FRAME; x < across - FRAME; x++) {
    for (let k = 0; k < 3; k++) if (Math.abs(data[4 * (across * y + x) + k]! - data[middle + k]!) > 24) return false;
  }
  return true;
}

// The picture in the file as large as ours, and what is drawn in it if it is a metafile.
export async function officePicture(thumbnail: Media, { width, height }: { readonly width: number; readonly height: number }, own: Fonts, app: string): Promise<{ readonly picture: Drawable; readonly scene?: Scene }> {
  const shown = await toDisplayable(thumbnail, own), drawn = shown && 'scene' in shown ? shown : undefined;
  const picture = drawn ? await painted(drawn, drawn.media, width, own)
    : await painted({ width, height, scene: [{ type: 'image', image: 'thumbnail', bounds: { x: 0, y: 0, width, height } }] }, { thumbnail }, width, own);
  if (/^(word|doc)$/.test(app)) withoutFrame(picture);
  return { ...(drawn && { scene: drawn.scene }), picture };
}

// Word draws a line around the page, which is not of the document: a hairline in metafiles, a few pixels in others. Ours lacks
// it, and on a page with little on it that would be most of the difference. What goes on inward is a page's own color.
function withoutFrame(picture: Drawable): void {
  const { width, height } = picture, context = picture.getContext('2d'), reach = Math.ceil(0.015 * height);
  const sides = [
    (i: number, wide = 1) => [0, i, width, wide], (i: number, wide = 1) => [0, height - i - wide, width, wide],
    (i: number, wide = 1) => [i, 0, wide, height], (i: number, wide = 1) => [width - i - wide, 0, wide, height],
  ] as const;
  const isLine = (side: typeof sides[number], i: number): boolean => {
    const { data } = context.getImageData(...side(i) as [number, number, number, number]);
    let dark = 0;
    for (let k = 0; k < data.length; k += 4) if (data[k]! + data[k + 1]! + data[k + 2]! < 3 * 245) dark++;
    return dark > 0.9 * data.length / 4;
  };
  const depths = sides.map((side) => Array.from({ length: reach }, (_, i) => i).findLastIndex((i) => isLine(side, i)));
  if (depths.filter((depth) => depth >= 0).length < 2 || depths.includes(reach - 1)) return;
  context.resetTransform(); // painting has left its scale
  context.fillStyle = 'white';
  sides.forEach((side, i) => { if (depths[i]! >= 0) context.fillRect(...side(0, depths[i]! + 2) as [number, number, number, number]); });
}

// Ours as PowerPoint makes a thumbnail: the slide as it is on a screen, at 96 pixels to the inch, each pixel the average of
// what falls on it, stored as a JPEG. Drawn in the small size at once, lines are much too strong.
export async function asThumbnail(page: Page, media: Readonly<Record<string, Media>>, own: Fonts, { width, height }: { readonly width: number; readonly height: number }, quality: number): Promise<Media> {
  const times = Math.max(1, Math.round(page.width * 96 / 72 / width)), large = await painted(page, media, times * width, own);
  const { data } = large.getContext('2d').getImageData(0, 0, large.width, large.height), { canvas: small, context } = canvas(width, height), result = context.createImageData(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let k = 0; k < 4; k++) {
    let sum = 0;
    for (let v = 0; v < times; v++) for (let u = 0; u < times; u++) sum += data[4 * (Math.min(large.height - 1, y * times + v) * large.width + x * times + u) + k]!;
    result.data[4 * (y * width + x) + k] = sum / times ** 2;
  }
  context.putImageData(result, 0, 0);
  return { type: 'image/jpeg', data: new Uint8Array(small.toBuffer('image/jpeg', quality)) };
}
