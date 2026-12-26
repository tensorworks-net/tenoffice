// Pictures in PDF: JPEG as it is, PNG as it is where PDF can read it, anything else as pixels.
import { readJpeg, withoutContradiction } from '../../image/jpeg.ts';
import { decodePng, encodePng, isPng, readPng } from '../../image/png.ts';
import type { Raster } from '../../image/raster.ts';
import { crc32 } from '../../package/checksum.ts';
import { filterPixels } from '../filters.ts';
import { contextOf } from '../canvas/layer.ts';
import type { LoadedImage } from '../images.ts';
import type { ImageFilter } from '../scene.ts';
import type { ArchiveLevel } from './archive.ts';
import type { Shared } from './content.ts';
import { name, type PdfDictionary, type PdfFile, type PdfValue, raw, type Ref } from './file.ts';
import { profileIn } from './profile.ts';

const IMAGE = { Type: name('XObject'), Subtype: name('Image') };
const GRAY = name('DeviceGray'), RGB = name('DeviceRGB'), CMYK = name('DeviceCMYK');

const MOST_PIXELS = 2 ** 25;               // that are drawn: a drawing says any size it likes

export function addImage(shared: Pick<Shared, 'file' | 'made' | 'createCanvas' | 'archive' | 'isShort'>, { media: { data }, source }: LoadedImage, filters: readonly ImageFilter[]): Ref | undefined {
  const { file, createCanvas, archive } = shared;
  // In an archive the amounts of ink have to say what color they are.
  const isVague = archive && readJpeg(data)?.components === 4 && !profileIn(data, 4);
  if (!filters.length && !isVague) {
    const spaceOf = (channels: number): PdfValue => colors(shared, data, channels), ready = jpeg(data, spaceOf) ?? undamaged(() => png(data, spaceOf));
    if (ready) return file.stream(ready.dictionary, ready.data);
  }
  let raster = isPng(data) && !(createCanvas && profileIn(data, 3)) ? undamaged(() => decodePng(data)) : undefined;
  if (!raster && source && createCanvas) {       // which has applied the profile, if there is one
    const smaller = Math.min(1, Math.sqrt(MOST_PIXELS / (source.width * source.height))), [width, height] = [source.width, source.height].map((size) => Math.max(1, Math.floor(size * smaller))) as [number, number];
    const context = contextOf(createCanvas(width, height));
    context.drawImage(source, 0, 0, width, height);
    raster = { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data) };
  }
  if (!raster && !createCanvas) shared.isShort = true;
  if (!raster) return undefined;
  filterPixels(raster.data, filters);
  return addRaster(file, raster, archive);
}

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
export function addRaster(file: PdfFile, { width, height, data }: Raster, archive?: ArchiveLevel): Ref {
  const alpha = new Uint8Array(data.length).fill(255);
  let opaque = true;
  for (let at = 0; at < data.length; at += 4) {
    const value = data[at + 3]!;
    if (value !== 255) opaque = false;
    alpha[at] = alpha[at + 1] = alpha[at + 2] = value;
  }
  const mask = opaque ? undefined : png(encodePng({ width, height, data: alpha }))!, color = mask && onlyColor(data);
  const picture = png(encodePng(color ? { width: 1, height: 1, data: color } : { width, height, data: data.map((value, i) => (i % 4 === 3 ? 255 : value)) }))!;
  const more = { Interpolate: archive ? undefined : true }; // they are only as fine as what is on them needs. An archive may not ask for it
  return file.stream({ ...picture.dictionary, ...more, SMask: mask && file.stream({ ...mask.dictionary, ...more }, mask.data) }, picture.data);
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
