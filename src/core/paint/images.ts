// Pictures made ready to draw. Painting cannot wait, so they are loaded beforehand: `loadImages(document.media,
// imagesIn(scene), { fonts })`.
import type { Media } from '../document/document.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { memory, numberOf } from './memory.ts';
import type { Paint, Scene } from './scene.ts';

export type Images = ReadonlyMap<string, LoadedImage>;

export interface LoadedImage {
  readonly width: number;                  // in its own pixels or units
  readonly height: number;
  readonly source?: CanvasImageSource & { readonly width: number; readonly height: number }; // shared by all who load it: not to be closed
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

export interface Loaded extends LoadedImage { readonly inside?: Images } // the pictures that a metafile shows

const known = memory<Promise<Loaded | undefined>>(1 << 26); // 256 MB

// Those that are missing or cannot be shown are left out. The pictures inside of metafiles come along. What was loaded
// lately is there at once and is the same object as before, so this may be called for every painting.
export async function loadImages(media: Readonly<Record<string, Media>>, ids: Iterable<string>, options: LoadOptions = {}): Promise<Images> {
  const images = new Map<string, LoadedImage>();
  await Promise.all(Array.from(ids, async (id) => {
    const loaded = media[id] && await loadedOf(media[id], options);
    if (!loaded) return;
    images.set(id, loaded);
    for (const [id, image] of loaded.inside ?? []) images.set(id, image);
  }));
  return images;
}

const loadedOf = (media: Media, options: LoadOptions): Promise<Loaded | undefined> =>
  known(media, `${numberOf(options.decode)} ${numberOf(options.fonts)}`, async (weigh) => {
    try {
      const { loadImage } = await import('./load-image.ts'), loaded = await loadImage(media, options);
      if (loaded?.source) weigh(loaded.width * loaded.height);
      return loaded;
    } catch {
      return undefined;                    // damaged
    }
  });
