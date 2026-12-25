// Pictures in PDF: JPEG as it is, PNG as it is where PDF can read it, anything else as pixels.
import { readJpeg, withoutContradiction } from '../../image/jpeg.ts';
import { decodePng, encodePng, isPng, readPng } from '../../image/png.ts';
import type { Raster } from '../../image/raster.ts';
import { filterPixels } from '../filters.ts';
import type { NewCanvas } from '../canvas/layer.ts';
import { contextOf } from '../canvas/layer.ts';
import type { LoadedImage } from '../images.ts';
import type { ImageFilter } from '../scene.ts';
import { name, type PdfDictionary, type PdfFile, type PdfValue, raw, type Ref } from './file.ts';

const IMAGE = { Type: name('XObject'), Subtype: name('Image') };
const GRAY = name('DeviceGray'), RGB = name('DeviceRGB'), CMYK = name('DeviceCMYK');

export function addImage(file: PdfFile, { media: { data }, source }: LoadedImage, filters: readonly ImageFilter[], createCanvas?: NewCanvas): Ref | undefined {
  if (!filters.length) {
    const ready = jpeg(data) ?? png(data);
    if (ready) return file.stream(ready.dictionary, ready.data);
  }
  let raster: Raster | undefined;
  if (isPng(data)) raster = decodePng(data);
  else if (source && createCanvas) {
    const { width, height } = source, context = contextOf(createCanvas(width, height));
    context.drawImage(source, 0, 0);
    raster = { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data) };
  }
  if (!raster) return undefined;
  filterPixels(raster.data, filters);
  return addRaster(file, raster);
}

interface Ready {
  readonly dictionary: PdfDictionary;
  readonly data: Uint8Array;
}

function jpeg(data: Uint8Array): Ready | undefined {
  const about = readJpeg(data);
  if (!about || about.depth !== 8) return undefined;
  const { width, height, components, inverted } = about;
  const space = components === 1 ? GRAY : components === 4 ? CMYK : RGB;
  return {
    data: withoutContradiction(data),
    dictionary: { ...IMAGE, Width: width, Height: height, BitsPerComponent: 8, ColorSpace: space, Filter: name('DCTDecode'), Decode: inverted ? [1, 0, 1, 0, 1, 0, 1, 0] : undefined },
  };
}

// The compressed rows of a PNG are what PDF calls predictor 15; but alpha and interlacing it does not know.
function png(data: Uint8Array): Ready | undefined {
  if (!isPng(data)) return undefined;
  const { width, height, depth, channels, type, interlaced, palette, transparency, data: rows } = readPng(data);
  if (interlaced || transparency || type === 4 || type === 6) return undefined;
  let space: PdfValue = channels === 1 ? GRAY : RGB;
  if (type === 3) {
    if (!palette) return undefined;
    space = [name('Indexed'), RGB, palette.length / 3 - 1, raw(`<${Array.from(palette, (byte) => byte.toString(16).padStart(2, '0')).join('')}>`)];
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
export function addRaster(file: PdfFile, { width, height, data }: Raster): Ref {
  const alpha = new Uint8Array(data.length).fill(255);
  let opaque = true;
  for (let at = 0; at < data.length; at += 4) {
    const value = data[at + 3]!;
    if (value !== 255) opaque = false;
    alpha[at] = alpha[at + 1] = alpha[at + 2] = value;
  }
  const mask = opaque ? undefined : png(encodePng({ width, height, data: alpha }))!, color = mask && onlyColor(data);
  const picture = png(encodePng(color ? { width: 1, height: 1, data: color } : { width, height, data: data.map((value, i) => (i % 4 === 3 ? 255 : value)) }))!;
  const more = { Interpolate: true };       // they are only as fine as what is on them needs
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
