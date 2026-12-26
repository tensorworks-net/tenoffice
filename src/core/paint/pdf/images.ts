// Pictures in PDF: JPEG as it is, PNG as it is where PDF can read it, anything else as pixels. Or all of them only as fine as
// somebody wants them.
import { isJpeg, readJpeg, withoutContradiction } from '../../image/jpeg.ts';
import { encodeJpeg } from '../../image/jpeg-writer.ts';
import { decodePng, encodePng, isPng, readPng } from '../../image/png.ts';
import type { Raster } from '../../image/raster.ts';
import { crc32 } from '../../package/checksum.ts';
import { filterPixels } from '../filters.ts';
import { contextOf } from '../canvas/layer.ts';
import type { LoadedImage } from '../images.ts';
import { type ImageFilter, imagesIn, type Scene } from '../scene.ts';
import type { ArchiveLevel } from './archive.ts';
import type { Shared } from './content.ts';
import { name, type PdfDictionary, type PdfFile, type PdfValue, raw, type Ref } from './file.ts';
import { profileIn } from './profile.ts';

const IMAGE = { Type: name('XObject'), Subtype: name('Image') };
const GRAY = name('DeviceGray'), RGB = name('DeviceRGB'), CMYK = name('DeviceCMYK');

const MOST_PIXELS = 2 ** 25;               // that are drawn: a drawing says any size it likes

// How large pictures may be, if they are not to be as they are.
export interface PictureSize {
  readonly density?: number;               // at most so many pixels to the inch, where the picture is largest
  readonly quality?: number;               // of photos, 0–1, as JPEG
}

// The pictures that are drawn, and so have to be decoded before a page is written: those in what PDF cannot do itself. Of
// others that happens later, if at all: see `Pictures.finish`.
export function drawnIn(scene: Scene, found = new Set<string>()): Set<string> {
  for (const item of scene) {
    if (item.type === 'group') { if (item.effects?.length) imagesIn(item.items, found); else drawnIn(item.items, found); }
    else if (item.type !== 'image' || item.filters?.length) imagesIn([item], found);
  }
  return found;
}

// All that is on the pages. They are written at the end, when it is known how large each of them is shown.
export class Pictures {
  readonly #kept = new Map<number, LoadedImage[]>(); // by the length of their data
  readonly #used = new Map<string, { readonly ref: Ref; readonly image: LoadedImage; readonly filters: readonly ImageFilter[]; width: number; height: number }>();
  readonly #file: PdfFile;
  readonly #size: PictureSize;

  constructor(file: PdfFile, size: PictureSize = {}) {
    this.#file = file;
    this.#size = size;
  }

  // `width` and `height` are those of the whole picture on the page, in points.
  use(image: LoadedImage, filters: readonly ImageFilter[], width: number, height: number): Ref {
    const key = `${this.#keyOf(image)} ${JSON.stringify(filters)}`, known = this.#used.get(key);
    if (!known) this.#used.set(key, { ref: this.#file.reserve(), image, filters, width, height });
    else Object.assign(known, { width: Math.max(known.width, width), height: Math.max(known.height, height) });
    return known?.ref ?? this.#used.get(key)!.ref;
  }

  // Some documents have the same picture under many names.
  #keyOf(image: LoadedImage): string {
    const { data } = image.media, { length } = data;
    let alike = this.#kept.get(length);
    if (!alike) this.#kept.set(length, alike = []);
    const place = alike.findIndex(({ media }) => media.data === data || data.every((byte, i) => byte === media.data[i]));
    return `${length} ${place < 0 ? alike.push(image) - 1 : place}`;
  }

  // Asks for the pixels of those that need them and have not been decoded, one after the other: all at once they may be gigabytes.
  * finish(shared: ForPictures): Decoding<void> {
    for (const { ref, image, filters, width, height } of this.#used.values()) {
      const made = (yield* pictureFor(shared, image, filters, this.#size, { width, height })) ?? NOTHING;
      this.#file.stream(made.dictionary, made.data, ref);
    }
    this.#used.clear();
  }
}
export type Decoding<T> = Generator<LoadedImage, T, LoadedImage['source']>;
type ForPictures = Pick<Shared, 'file' | 'made' | 'createCanvas' | 'archive' | 'isShort'>;
// One pixel, which is not drawn.
const NOTHING: Ready = { dictionary: { ...IMAGE, Width: 1, Height: 1, ImageMask: true, BitsPerComponent: 1 }, data: Uint8Array.of(0x80) };

function* pictureFor(shared: ForPictures, image: LoadedImage, filters: readonly ImageFilter[], { density = Infinity, quality }: PictureSize, shown: { readonly width: number; readonly height: number }): Decoding<Ready | undefined> {
  const { file, createCanvas, archive } = shared, { data } = image.media;
  const wanted = (density / 72) * Math.max(shown.width / image.width, shown.height / image.height), isLarge = wanted < WORTH;
  // In an archive the amounts of ink have to say what color they are.
  const isVague = archive && readJpeg(data)?.components === 4 && !profileIn(data, 4);
  let ready: Ready | undefined;
  if (!filters.length && !isVague) {
    const spaceOf = (channels: number): PdfValue => colors(shared, data, channels);
    ready = jpeg(data, spaceOf) ?? undamaged(() => png(data, spaceOf));
    if (ready && !isLarge && quality === undefined) return ready;
  }
  let raster = !isLarge && isPng(data) && !(createCanvas && profileIn(data, 3)) ? undamaged(() => decodePng(data)) : undefined;
  const source = raster || !createCanvas ? undefined : image.source ?? (yield image);
  if (source && createCanvas) {            // which has applied the profile, if there is one
    const scale = Math.min(1, isLarge ? wanted : 1, Math.sqrt(MOST_PIXELS / (source.width * source.height))), [width, height] = [source.width, source.height].map((size) => Math.max(1, Math.round(size * scale))) as [number, number];
    const context = contextOf(createCanvas(width, height));
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
    raster = { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data) };
  }
  if (!raster && !createCanvas) shared.isShort = true;
  if (!raster) return ready;
  filterPixels(raster.data, filters);
  const made = readyRaster(file, raster, archive, isJpeg(data) ? quality ?? USUAL_QUALITY : quality, isJpeg(data));
  return ready && ready.data.length <= made.data.length ? ready : made;
}
const WORTH = 0.9;                         // it is made smaller only if it gets at least so much smaller
const USUAL_QUALITY = 0.9;                 // of a photo that is made smaller

// Browsers show some pictures that are too damaged for us.
const undamaged = <T>(read: () => T): T | undefined => { try { return read(); } catch { return undefined; } };

interface Ready {
  readonly dictionary: PdfDictionary;
  readonly data: Uint8Array;
}

// What so many channels mean: the colors of the picture's profile (8.6.5.5), or else those of the device. All photos of one
// camera have the same profile, which is in the file once.
function colors({ file, made }: Pick<Shared, 'file' | 'made'>, picture: Uint8Array, channels: number): PdfValue {
  const device = channels === 1 ? GRAY : channels === 4 ? CMYK : RGB, profile = profileIn(picture, channels);
  if (!profile) return device;
  const key = `profile ${profile.length} ${crc32(profile)}`;
  if (!made.has(key)) made.set(key, file.stream({ N: channels, Alternate: device }, profile));
  return [name('ICCBased'), made.get(key)!];
}

function jpeg(data: Uint8Array, spaceOf: (channels: number) => PdfValue): Ready | undefined {
  const about = readJpeg(data);
  if (!about || about.depth !== 8) return undefined;
  const { width, height, components, inverted } = about;
  return {
    data: withoutContradiction(data),
    dictionary: { ...IMAGE, Width: width, Height: height, BitsPerComponent: 8, ColorSpace: spaceOf(components), Filter: name('DCTDecode'), Decode: inverted ? [1, 0, 1, 0, 1, 0, 1, 0] : undefined },
  };
}

// The compressed rows of a PNG are what PDF calls predictor 15; but alpha and interlacing it does not know.
function png(data: Uint8Array, spaceOf = (channels: number): PdfValue => (channels === 1 ? GRAY : RGB)): Ready | undefined {
  if (!isPng(data)) return undefined;
  const { width, height, depth, channels, type, interlaced, palette, transparency, data: rows } = readPng(data);
  if (interlaced || transparency || type === 4 || type === 6) return undefined;
  let space = spaceOf(type === 3 ? 3 : channels);
  if (type === 3) {
    if (!palette) return undefined;
    space = [name('Indexed'), space, palette.length / 3 - 1, raw(`<${Array.from(palette, (byte) => byte.toString(16).padStart(2, '0')).join('')}>`)];
  }
  return {
    data: rows,
    dictionary: {
      ...IMAGE, Width: width, Height: height, BitsPerComponent: depth, ColorSpace: space, Filter: name('FlateDecode'),
      DecodeParms: { Predictor: 15, Colors: channels, BitsPerComponent: depth, Columns: width },
    },
  };
}

// Colors and alpha are two pictures, the second the mask of the first. PNG has the more compact ways to write both.
export const addRaster = (file: PdfFile, raster: Raster, archive?: ArchiveLevel): Ref => { const { dictionary, data } = readyRaster(file, raster, archive); return file.stream(dictionary, data); };

// `quality`: a photo may be a JPEG, and one that was no photo so far only if that is much smaller.
function readyRaster(file: PdfFile, { width, height, data }: Raster, archive?: ArchiveLevel, quality?: number, isPhoto = false): Ready {
  const alpha = new Uint8Array(data.length).fill(255);
  let opaque = true;
  for (let at = 0; at < data.length; at += 4) {
    const value = data[at + 3]!;
    if (value !== 255) opaque = false;
    alpha[at] = alpha[at + 1] = alpha[at + 2] = value;
  }
  const mask = opaque ? undefined : png(encodePng({ width, height, data: alpha }))!, color = mask && onlyColor(data);
  const solid: Raster = color ? { width: 1, height: 1, data: color } : opaque ? { width, height, data } : { width, height, data: data.map((value, i) => (i % 4 === 3 ? 255 : value)) };
  const photo = quality === undefined || color ? undefined : jpeg(encodeJpeg(solid, { quality }), () => RGB), exact = photo && isPhoto ? undefined : png(encodePng(solid))!;
  const picture = exact && !(photo && photo.data.length < exact.data.length / 2) ? exact : photo!;
  const more = { Interpolate: archive ? undefined : true }; // they are only as fine as what is on them needs. An archive may not ask for it
  return { dictionary: { ...picture.dictionary, ...more, SMask: mask && file.stream({ ...mask.dictionary, ...more }, mask.data) }, data: picture.data };
}

// The color of a picture that has but one, as shadows do: a single pixel behind the mask is enough for it. The less
// opaque a pixel is, the less exactly a canvas knows its color, and the less it matters.
function onlyColor(data: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  let most = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > data[most + 3]!) most = at;
  const color = Uint8Array.of(data[most]!, data[most + 1]!, data[most + 2]!, 255);
  for (let at = 0; at < data.length; at += 4) {
    for (let i = 0; i < 3; i++) if (Math.abs(data[at + i]! - color[i]!) * data[at + 3]! > 2 * 255) return undefined;
  }
  return color;
}
