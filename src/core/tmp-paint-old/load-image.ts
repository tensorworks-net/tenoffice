// Makes a picture ready to draw. Loaded when a document has one, for it knows all kinds of them.
import type { Media } from '../document/document.ts';
import { toDisplayable } from '../image/displayable.ts';
import { ascii, isJpeg, segments } from '../image/jpeg.ts';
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
  const data = shown.type === 'image/svg+xml' ? withSvgSize(shown.data) : withoutOrientation(shown.data), source = await (options.decode ?? decodeInBrowser)(data, shown.type);
  return source && { width: source.width, height: source.height, source, media: { ...shown, data } };
}

// Office shows a photo as it is stored, even if a note in it says that the camera was held sideways. Browsers turn it,
// each way of drawing it differently, so the note is taken out.
function withoutOrientation(data: Uint8Array): Uint8Array {
  if (!isJpeg(data)) return data;
  const note = [...segments(data)].find(({ marker, body }) => marker === 0xe1 && ascii(body, 0, 4) === 'Exif');
  return note ? concat([data.subarray(0, note.start), data.subarray(note.start + 4 + note.body.length)]) : data;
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
