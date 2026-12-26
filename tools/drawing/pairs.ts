// Documents with the picture that Office itself put in of their first page or slide, and ours of the same, for the tools
// that compare the two.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { Media } from '../../src/core/document/document.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { isCfb, readCfb, readStream } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { textContent } from '../../src/core/package/xml.ts';
import { pathBounds } from '../../src/core/paint/bounds.ts';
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

// Word ends the metafile of a page with a hairline around all of it, which is not of the document. Ours would lack it, and
// on a page with little on it that is most of the difference.
export function withoutFrame<T extends { readonly width: number; readonly height: number; readonly scene: Scene }>(picture: T): T {
  const { width, height, scene } = picture, at = scene.findLastIndex((item) => {
    const bounds = item.type === 'path' && !item.fill && item.stroke ? pathBounds(item.path) : undefined, near = (a: number, b: number): boolean => Math.abs(a - b) < 0.01 * height;
    return bounds !== undefined && near(bounds.x, 0) && near(bounds.y, 0) && near(bounds.width, width) && near(bounds.height, height);
  });
  return at < 0 || at < scene.length - 3 ? picture : { ...picture, scene: scene.toSpliced(at, 1) };
}
