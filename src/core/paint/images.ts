// Pictures made ready to draw. Painting cannot wait, so they are loaded beforehand: `loadImages(document.media,
// imagesIn(scene), { fonts })`.
import type { Media } from '../document/document.ts';
import { entryOf } from '../entries.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { memory, numberOf } from './memory.ts';
import { imagesIn, type Scene } from './scene.ts';

export { imagesIn };

export type Images = ReadonlyMap<string, LoadedImage>;

export interface LoadedImage {
  readonly width: number;                  // in its own pixels or units
  readonly height: number;
  readonly source?: CanvasImageSource & { readonly width: number; readonly height: number }; // shared by all who load it: not to be closed
  readonly isFilm?: boolean;               // the source shows another picture each time
  readonly scene?: Scene;                  // instead: a metafile, which is drawn at whatever size it is needed
  readonly media: Media;                   // that a browser can show, or else the metafile
}

export interface LoadOptions {
  readonly decode?: DecodeImage;           // where there is no browser to do it
  readonly fonts?: Fonts;                  // for the text in metafiles, which are not loaded without
  readonly later?: boolean;                // those that say how large they are come without `source`: see `decoded`
}
export type DecodeImage = (data: Uint8Array, type: string) => Promise<LoadedImage['source']>;

export interface Loaded extends LoadedImage { readonly inside?: Images } // the pictures that a metafile shows

const known = memory<Promise<Loaded | undefined>>(1 << 26); // 256 MB

// Those that are missing or cannot be shown are left out. The pictures inside of metafiles come along. What was loaded
// lately is there at once and is the same object as before, so this may be called for every painting.
export async function loadImages(media: Readonly<Record<string, Media>>, ids: Iterable<string>, options: LoadOptions = {}): Promise<Images> {
  const images = new Map<string, LoadedImage>();
  await Promise.all(Array.from(ids, async (id) => {
    const one = entryOf(media, id), loaded = one && await loadedOf(one, options);
    if (!loaded) return;
    images.set(id, loaded);
    for (const [id, image] of loaded.inside ?? []) images.set(id, image);
  }));
  return images;
}

// The pictures whose pixels it takes to write a scene as SVG or PDF: those that these cannot show as they are, and so are drawn. Others may
// be loaded for `later`, for hundreds of photos take gigabytes when all are decoded.
export function drawnIn(scene: Scene, found = new Set<string>()): Set<string> {
  for (const item of scene) {
    if (item.type === 'group') { if (item.effects?.length) imagesIn(item.items, found); else drawnIn(item.items, found); }
    else if (item.type !== 'image' || item.filters?.length) imagesIn([item], found);
  }
  return found;
}

// The pixels of a picture that was loaded without.
export const decoded = async ({ media }: LoadedImage, { decode }: LoadOptions = {}): Promise<LoadedImage['source']> => (await loadedOf(media, { decode }))?.source;

const loadedOf = (media: Media, options: LoadOptions): Promise<Loaded | undefined> =>
  known(media, `${numberOf(options.decode)} ${numberOf(options.fonts)} ${options.later}`, async (weigh) => {
    try {
      const { loadImage } = await import('./load-image.ts'), loaded = await loadImage(media, options);
      if (loaded?.source) weigh(loaded.width * loaded.height);
      return loaded;
    } catch {
      return undefined;                    // damaged
    }
  });
