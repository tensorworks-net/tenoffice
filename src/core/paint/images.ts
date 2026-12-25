// Pictures made ready to draw. Painting cannot wait, so they are loaded beforehand: `loadImages(document.media,
// imagesIn(scene), { fonts })`.
import type { Media } from '../document/document.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { toDisplayable } from '../image/displayable.ts';
import { ascii, isJpeg, segments } from '../image/jpeg.ts';
import { withSvgSize } from '../image/sniff.ts';
import { concat } from '../package/bytes.ts';
import type { Paint, Scene } from './scene.ts';

export type Images = ReadonlyMap<string, LoadedImage>;

export interface LoadedImage {
  readonly width: number;                  // in its own pixels or units
  readonly height: number;
  readonly source?: CanvasImageSource & { readonly width: number; readonly height: number };
  readonly scene?: Scene;                  // instead: a metafile, which is drawn at whatever size it is needed
  readonly media: Media;                   // that a browser can show, or else the metafile
}

// The ids of all pictures a scene shows, also in patterns.
export function imagesIn(scene: Scene, found = new Set<string>()): Set<string> {
  const look = (paint: Paint | undefined) => { if (paint?.type === 'pattern') imagesIn(paint.tile, found); };
  for (const item of scene) {
    if (item.type === 'image') found.add(item.image);
    else if (item.type === 'group') imagesIn(item.items, found);
    else {
      look(item.fill);
      look(item.stroke?.paint);
    }
  }
  return found;
}

export interface LoadOptions {
  readonly decode?: DecodeImage;           // where there is no browser to do it
  readonly fonts?: Fonts;                  // for the text in metafiles, which are not loaded without
}
export type DecodeImage = (data: Uint8Array, type: string) => Promise<LoadedImage['source']>;

// Those that are missing or cannot be shown are left out. The pictures inside of metafiles come along.
export async function loadImages(media: Readonly<Record<string, Media>>, ids: Iterable<string>, options: LoadOptions = {}): Promise<Images> {
  const images = new Map<string, LoadedImage>();
  await Promise.all(Array.from(ids, async (id) => {
    const loaded = media[id] && await loadImage(media[id], options).catch(() => undefined);
    if (!loaded) return;
    const { inside, ...image } = loaded;
    images.set(id, image);
    for (const [id, image] of inside ?? []) images.set(id, image);
  }));
  return images;
}

interface Loaded extends LoadedImage { readonly inside?: Images } // what pictures a metafile shows

async function loadImage(original: Media, options: LoadOptions): Promise<Loaded | undefined> {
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
