// Makes a picture ready to draw. Loaded when a document has one, for it knows all kinds of them.
import type { Media } from '../document/document.ts';
import { toDisplayable } from '../image/displayable.ts';
import { ascii, isJpeg, readJpeg, segments } from '../image/jpeg.ts';
import { isPng } from '../image/png-header.ts';
import { withSvgSize } from '../image/sniff.ts';
import { concat } from '../package/bytes.ts';
import { type Loaded, type LoadedImage, loadImages, type LoadOptions } from './images.ts';

export async function loadImage(original: Media, options: LoadOptions): Promise<Loaded | undefined> {
  const shown = await toDisplayable(original, options.fonts);
  if (!shown) return undefined;
  if ('scene' in shown) {
    const { width, height, scene, media } = shown;
    return { width, height, scene, media: original, inside: await loadImages(media, Object.keys(media), options) };
  }
  const data = shown.type === 'image/svg+xml' ? withSvgSize(shown.data) : withoutNotes(shown.data), source = await (options.decode ?? decodeInBrowser)(data, shown.type);
  return source && { width: source.width, height: source.height, source, media: { ...shown, data } };
}

// Office shows a picture as it is stored, even if a note in it says that the camera was held sideways or that the colors
// are those of another screen. Browsers heed the notes, and not all in the same way, so they are taken out.
function withoutNotes(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [start, end] of isJpeg(data) ? notesInJpeg(data) : isPng(data) ? notesInPng(data) : []) {
    parts.push(data.subarray(at, start));
    at = end;
  }
  return at ? concat([...parts, data.subarray(at)]) : data;
}

type Note = readonly [start: number, end: number];

function* notesInJpeg(data: Uint8Array): Generator<Note> {
  const isInk = readJpeg(data)?.components === 4; // what color that is only the profile says
  for (const { marker, body, start } of segments(data)) {
    const isNote = marker === 0xe1 ? ascii(body, 0, 4) === 'Exif' : marker === 0xe2 && !isInk && ascii(body, 0, 11) === 'ICC_PROFILE';
    if (isNote) yield [start, start + 4 + body.length];
  }
}

const PNG_NOTES = ['gAMA', 'cHRM', 'iCCP', 'sRGB', 'cICP', 'eXIf'];

function* notesInPng(data: Uint8Array): Generator<Note> {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  for (let at = 8; at + 12 <= data.length; ) {
    const end = at + 12 + view.getUint32(at), type = ascii(data, at + 4, 4);
    if (type === 'IDAT') return;
    if (PNG_NOTES.includes(type) && end <= data.length) yield [at, end];
    at = end;
  }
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
