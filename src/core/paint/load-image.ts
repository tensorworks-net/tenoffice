// Makes a picture ready to draw. Loaded when a document has one, for it knows all kinds of them.
import type { Media } from '../document/document.ts';
import { toDisplayable } from '../image/displayable.ts';
import { ascii, isJpeg, segments } from '../image/jpeg.ts';
import { isPng } from '../image/png-header.ts';
import { sniff, withSvgSize } from '../image/sniff.ts';
import { limit } from '../limits.ts';
import { concat } from '../package/bytes.ts';
import { type Loaded, type LoadedImage, loadImages, type LoadOptions } from './images.ts';

export async function loadImage(original: Media, options: LoadOptions): Promise<Loaded | undefined> {
  const shown = await toDisplayable(original, options.fonts);
  if (!shown) return undefined;
  if ('scene' in shown) {
    const { width, height, scene, media } = shown;
    return { width, height, scene, media: original, inside: await loadImages(media, Object.keys(media), options) };
  }
  const isDrawn = shown.type === 'image/svg+xml', { width = 0, height = 0 } = isDrawn ? {} : sniff(shown.data) ?? {};
  if (width * height > limit('pixels')) return undefined; // which a kilobyte can say
  const data = isDrawn ? withSvgSize(shown.data) : asOfficeReads(shown.data);
  if (options.later && width && height) return { width, height, media: { ...shown, data } };
  const source = await (options.decode ?? decodeInBrowser)(data, shown.type);
  return source && { width: source.width, height: source.height, source, media: { ...shown, data } };
}

// Office goes by the color profile in a picture, as browsers do. But it shows the picture as it is stored even if a note in it
// says that the camera was held sideways, or how bright the screen was that it was made on. Browsers heed those notes, so they
// are taken out. (The thumbnails that PowerPoint saves of its slides tell.)
function asOfficeReads(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [start, end, instead] of isJpeg(data) ? changesToJpeg(data) : isPng(data) ? changesToPng(data) : []) {
    parts.push(data.subarray(at, start), ...instead ? [instead] : []);
    at = end;
  }
  return at ? concat([...parts, data.subarray(at)]) : data;
}

type Change = readonly [start: number, end: number, instead?: Uint8Array];

function* changesToJpeg(data: Uint8Array): Generator<Change> {
  for (const { marker, body, start } of segments(data)) if (marker === 0xe1 && ascii(body, 0, 4) === 'Exif') yield [start, start + 4 + body.length];
}

const PNG_NOTES = ['gAMA', 'cHRM', 'cICP', 'eXIf'];
const PNG_END = Uint8Array.of(0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82);

function* changesToPng(data: Uint8Array): Generator<Change> {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  let at = 8, hasPixels = false;
  while (at + 12 <= data.length) {
    const end = at + 12 + view.getUint32(at), type = ascii(data, at + 4, 4);
    if (type === 'IEND') return;
    hasPixels ||= type === 'IDAT';
    if (!hasPixels && PNG_NOTES.includes(type) && end <= data.length) yield [at, end];
    at = end;
  }
  if (at <= data.length) yield [at, data.length, PNG_END]; // cut off behind the pixels, which WebKit does not forgive
}

async function decodeInBrowser(data: Uint8Array, type: string): Promise<LoadedImage['source']> {
  const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type });
  if (type !== 'image/svg+xml') return createImageBitmap(blob, { imageOrientation: 'none' });
  const image = new Image();               // bitmaps are not made of SVG, so there is none of it in a worker
  image.src = URL.createObjectURL(blob);
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  return image;
}
