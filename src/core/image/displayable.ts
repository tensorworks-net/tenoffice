// Turns the pictures that browsers cannot show into something else: pixels as a PNG, drawings as a scene. The code for
// each kind is only loaded when there is one.
import type { Media } from '../document/document.ts';
import { entryOf } from '../entries.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { isBmp } from './dib-header.ts';
import type { Raster } from './raster.ts';
import type { Picture, RawPicture } from './recorder.ts';
import { inSlices } from './slices.ts';
import { sniff } from './sniff.ts';

type Shown = Media | Raster | RawPicture | undefined;

const CONVERTERS: Readonly<Record<string, (data: Uint8Array, fonts: Fonts | undefined) => Promise<Shown>>> = {
  'image/x-emf': async (data, fonts) => fonts && inSlices((await import('./emf.ts')).emfSteps(data, fonts)),
  'image/x-wmf': async (data, fonts) => fonts && inSlices((await import('./wmf.ts')).wmfSteps(data, fonts)),
  'image/x-pict': async (data, fonts) => fonts && inSlices((await import('./pict.ts')).pictSteps(data, fonts)),
  'image/x-svm': async (data, fonts) => fonts && inSlices((await import('./svm.ts')).svmSteps(data, fonts)),
  'image/tiff': async (data) => inSlices((await import('./tiff.ts')).tiffSteps(data)),
  'image/x-pcx': async (data) => (await import('./pcx.ts')).readPcx(data),
  'image/x-tga': async (data) => (await import('./tga.ts')).readTga(data),
  'image/x-eps': async (data) => (await import('./eps.ts')).epsPreview(data),
  // Browsers know most kinds of these, but not all, and none without the file's header.
  'image/bmp': async (data) => {
    const { readBmp, readDib } = await import('./dib.ts'), pixels = (isBmp(data) ? readBmp(data) : readDib(data)).decode();
    return pixels instanceof Uint8Array ? { type: '', data: pixels } : pixels;
  },
  'application/gzip': async (data) => ({ type: '', data: (await import('../package/inflate.ts')).gunzip(data) }),
  'image/vnd.ms-photo': async () => undefined, // Office always keeps a PNG or JPEG of these as well
};

// The picture itself if browsers can show it, else a converted one or a drawing, or nothing if there is no way to show it.
// Pictures inside of a drawing (its `media`) may have to be converted too. There are no drawings without fonts.
export async function toDisplayable(media: Media, fonts?: Fonts): Promise<Media | Picture | undefined> {
  let shown: Shown = media;
  // A file may be packed or be the preview in another one, but not forever.
  for (let i = 0; i < 4 && shown; i++) {
    if ('scene' in shown) return { ...shown, media: Object.fromEntries(await Promise.all(Object.entries(shown.media).map(async ([id, inside]) => [id, await compressed(inside)] as const))) };
    if ('width' in shown) return compressed(shown);
    const current: Media = shown, type: string = sniff(current.data)?.type ?? current.type, convert = entryOf(CONVERTERS, type);
    if (!convert) return type === current.type ? current : { ...current, type };
    try {
      shown = await convert(current.data, fonts);
    } catch {
      return undefined;                    // too damaged to show
    }
  }
  return undefined;
}

const compressed = async (picture: Media | Raster): Promise<Media> =>
  ('type' in picture ? picture : { type: 'image/png', data: await (await import('./png.ts')).encodePngInSlices(picture) });
