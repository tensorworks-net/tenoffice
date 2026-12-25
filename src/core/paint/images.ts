// Pictures made ready to draw. Painting cannot wait, so they are loaded beforehand: `loadImages(document.media,
// imagesIn(scene))`.
import type { Media } from '../document/document.ts';
import type { Paint, Scene } from './scene.ts';

export type Images = ReadonlyMap<string, LoadedImage>;

export interface LoadedImage {
  readonly width: number;                  // in its own pixels or units
  readonly height: number;
  readonly source?: CanvasImageSource & { readonly width: number; readonly height: number };
  readonly scene?: Scene;                  // instead: a metafile, which is drawn at whatever size it is needed
  readonly media: Media;                   // what it was loaded from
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

// How pictures are decoded: by the browser, or by what a program elsewhere passes instead.
export type DecodeImage = (data: Uint8Array, type: string) => Promise<LoadedImage['source']>;

// Those that cannot be shown are left out.
export async function loadImages(media: Readonly<Record<string, Media>>, ids: Iterable<string>, decode: DecodeImage = decodeInBrowser): Promise<Images> {
  const images = new Map<string, LoadedImage>();
  await Promise.all(Array.from(ids, async (id) => {
    const image = media[id] && await loadImage(media[id], decode).catch(() => undefined);
    if (image) images.set(id, image);
  }));
  return images;
}

async function loadImage(media: Media, decode: DecodeImage): Promise<LoadedImage | undefined> {
  const source = await decode(media.data, media.type);
  return source && { width: source.width, height: source.height, source, media };
}

async function decodeInBrowser(data: Uint8Array, type: string): Promise<LoadedImage['source']> {
  const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type });
  if (type !== 'image/svg+xml') return createImageBitmap(blob, { imageOrientation: 'none' });
  const image = new Image();               // bitmaps are not made of SVG
  image.src = URL.createObjectURL(blob);
  await image.decode();
  return image;
}
