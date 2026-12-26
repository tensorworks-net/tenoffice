// What Office computes into pictures: "Corrections", "Color", "Artistic Effects" and "Remove Background". The picture as it was goes along,
// in the way Office keeps it, so that each effect can be changed or taken back, there and here. It takes a while (seconds for a
// photograph), so each of these gives a promise of the command that puts the results into the document as it is by then. An entry point
// of its own, to be loaded when somebody wants it. What there is to choose from: gallery/corrections.ts.
import type { Media } from '../../document/document.ts';
import { get, type Edit, type Path } from '../../document/op.ts';
import { entryOf } from '../../entries.ts';
import { withDensity } from '../../image/density.ts';
import { applyEffects, boxOf, withoutBackground } from '../../image/effects/index.ts';
import { encodeJpeg } from '../../image/jpeg-writer.ts';
import { decodeJxr, encodeJxr, JXR } from '../../image/jxr/index.ts';
import { decodePng, encodePngInSlices } from '../../image/png.ts';
import { createRaster, type Raster } from '../../image/raster.ts';
import { sniff } from '../../image/sniff.ts';
import { contextOf, offscreen, type NewCanvas } from '../../paint/canvas/layer.ts';
import { loadImages, type DecodeImage } from '../../paint/images.ts';
import type { Drawing, ImageFill, PictureEffect } from '../model.ts';
import { Draft } from './draft.ts';
import { lookingIn } from './look.ts';
import { addMedia } from './media.ts';
import { resetPicture } from './picture.ts';
import { selectedIn, type DrawingOptions, type DrawingSelection } from './places.ts';
import type { Point } from './transform.ts';

export { applyEffects } from '../../image/effects/index.ts'; // for a preview, on a small picture

type Kind = PictureEffect['type'];
type Of<K extends Kind> = Omit<Extract<PictureEffect, { type: K }>, 'type' | 'hidden'>;
// One of each kind at most. Null takes it away, and what is not named stays. Which part of a picture stays without its background is found out.
export type EffectChange = { readonly [K in Exclude<Kind, 'background' | 'other'>]?: Of<K> | null } & { readonly background?: Partial<Of<'background'>> | null };

export interface Surroundings {
  readonly decode?: DecodeImage;           // where there is no browser to do it
  readonly createCanvas?: NewCanvas;
}
export type Finished = <D>(document: D) => Edit<DrawingSelection>;

const ORDER: readonly Kind[] = ['background', 'artistic', 'sharpness', 'temperature', 'saturation', 'light', 'other']; // as Office applies them
const OPAQUE_AS_JPEG = 'image/jpeg', STRIP = 1 << 24; // pixels at once: no canvas on an iPhone is larger

// Whether it does anything.
function isSeen(effect: PictureEffect): boolean {
  switch (effect.type) {
    case 'light': return effect.brightness !== 0 || effect.contrast !== 0;
    case 'temperature': return effect.kelvin !== 6500;
    case 'saturation': return effect.amount !== 1;
    case 'sharpness': return effect.amount !== 0;
    default: return true;
  }
}

// Changes what is computed into the selected pictures, and into the pictures that fill selected shapes; null takes it all back. Metafiles
// and SVG stay as they are, as in Office, and so does what cannot be read.
export async function changeEffects(document: unknown, selection: DrawingSelection, change: EffectChange | null, surroundings: Surroundings = {}): Promise<Finished> {
  const results = new Map<string, Promise<Result | undefined>>();
  for (const { image } of imagesIn(document, selection)) {
    const key = keyOf(image);
    if (!results.has(key)) results.set(key, computed(document, image, change, surroundings));
  }
  const found = new Map(await Promise.all(Array.from(results, async ([key, result]) => [key, await result] as const)));
  return (now) => {
    const draft = new Draft<unknown>(now);
    // Pictures that were replaced meanwhile are not among them.
    for (const { path, image } of imagesIn(now, selection)) {
      const result = found.get(keyOf(image));
      if (!result) continue;
      const original = result.layer && addMedia(draft, result.layer.original);
      draft.patch(path, { media: addMedia(draft, result.media), url: undefined, svg: undefined, layer: result.layer && { media: original, effects: result.layer.effects } });
    }
    return { ops: draft.ops, selection };
  };
}

// As the pictures were inserted: without all that was done to their looks, and, if wanted, whole and in their own size.
export async function resetPictures(document: unknown, selection: DrawingSelection, options: DrawingOptions & Surroundings & { readonly size?: boolean } = {}): Promise<Finished> {
  const without = await changeEffects(document, selection, null, options);
  return (now) => {
    const draft = new Draft<unknown>(now);
    draft.add(without(now).ops);
    draft.add(resetPicture(draft.document, selection, options).ops);
    return { ops: draft.ops, selection };
  };
}

// The color of the picture at a point of it, 0–1 from its left top: what `setTransparentColor` wants to know.
export async function colorAt(document: unknown, { image }: { readonly image: ImageFill }, [x, y]: Point, surroundings: Surroundings = {}): Promise<string | undefined> {
  const media = image.media === undefined ? undefined : entryOf(get(document, ['media']) as Readonly<Record<string, Media>> | undefined, image.media), raster = media && await pixelsOfMedia(media, surroundings);
  if (!raster || !(x >= 0 && x < 1 && y >= 0 && y < 1)) return undefined;
  const at = 4 * (Math.floor(y * raster.height) * raster.width + Math.floor(x * raster.width));
  return Array.from(raster.data.subarray(at, at + 3), (value) => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function* imagesIn(document: unknown, selection: DrawingSelection): Generator<{ readonly path: Path; readonly image: ImageFill }> {
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    const image = imageOf(drawing);
    if (image) yield { path: [...path, drawing.type === 'picture' ? 'image' : 'fill'], image };
  }
}
const imageOf = (drawing: Drawing): ImageFill | undefined => (drawing.type === 'picture' ? drawing.image : drawing.type === 'shape' && drawing.fill?.type === 'image' ? drawing.fill : undefined);
const keyOf = ({ media, layer }: ImageFill): string => JSON.stringify([media, layer]);

interface Result {
  readonly media: Media;
  readonly layer?: { readonly original: Media; readonly effects: readonly PictureEffect[] };
}

async function computed(document: unknown, { media, layer }: ImageFill, change: EffectChange | null, surroundings: Surroundings): Promise<Result | undefined> {
  const all = get(document, ['media']) as Readonly<Record<string, Media>> | undefined, mediaOf = (id: string | undefined): Media | undefined => (id === undefined ? undefined : entryOf(all, id));
  const shown = mediaOf(media), original = mediaOf(layer?.media) ?? shown;
  if (!shown || !original || (!change && !layer)) return undefined;
  const raster = await pixelsOfMedia(original, surroundings);
  if (!raster) return undefined;
  const changed: PictureEffect[] = Object.entries(change ?? {}).flatMap(([type, effect]) => (effect ? [{ type, ...effect } as PictureEffect] : []));
  const before = layer && mediaOf(layer.media) ? layer.effects : [], kept = change ? before.filter(({ type }) => !Object.hasOwn(change, type)) : [];

  // The background is removed from the original, whatever else is done. What was removed already stays so: Office may have done better.
  const [removal] = changed.flatMap((effect) => (effect.type === 'background' ? [effect] : [])), wasRemoved = kept.some(({ type, hidden }) => type === 'background' && !hidden);
  const cut = removal ? withoutBackground(raster, removal) : wasRemoved ? await pixelsOfMedia(shown, surroundings) : undefined;
  if (removal && !cut) return undefined;
  const effects = [...kept, ...changed.filter(isSeen)].map((effect): PictureEffect => (effect === removal && cut ? { ...effect, box: removal.box ?? boxOf(cut) } : effect))
    .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  if (!before.length && !effects.length) return undefined;

  const { dpi: [dpi] = [96] } = sniff(original.data) ?? {}, made = applyEffects(raster, effects, cut), name = shown.name && { name: shown.name };
  const isPhoto = (sniff(shown.data)?.type ?? shown.type) === OPAQUE_AS_JPEG && made.data.every((value, i) => (i & 3) !== 3 || value === 255);
  const data = withDensity(isPhoto ? encodeJpeg(made) : await encodePngInSlices(made), dpi);
  return {
    media: { type: isPhoto ? OPAQUE_AS_JPEG : 'image/png', data, ...name },
    ...(effects.length && { layer: { effects, original: original.type === JXR ? original : { type: JXR, data: encodeJxr(raster, dpi) } } }),
  };
}

// The pixels of a picture that is made of them.
async function pixelsOfMedia(media: Media, { decode, createCanvas = offscreen() }: Surroundings): Promise<Raster | undefined> {
  const type = sniff(media.data)?.type ?? media.type;
  try {
    if (type === JXR) return decodeJxr(media.data);
    if (type === 'image/png') return decodePng(media.data);
    const image = (await loadImages({ media }, ['media'], { decode })).get('media');
    if (!image?.source || !createCanvas || image.media.type === 'image/svg+xml') return undefined;
    const { source, width, height } = image, raster = createRaster(width, height), strip = Math.max(1, Math.floor(STRIP / width));
    for (let top = 0; top < height; top += strip) {
      const tall = Math.min(strip, height - top), context = contextOf(createCanvas(width, tall));
      context.drawImage(source, 0, -top);
      raster.data.set(context.getImageData(0, 0, width, tall).data, top * width * 4);
    }
    return raster;
  } catch {
    return undefined;                      // damaged, or too large
  }
}
