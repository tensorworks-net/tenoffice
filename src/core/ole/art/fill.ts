// How shapes are filled, and the pictures in them (MS-ODRAW 2.3.7 and 2.3.23).
import type { Fill, ImageChange, ImageFill, Insets } from '../../drawing/model.ts';
import { entryOf } from '../../entries.ts';
import { sniff } from '../../image/sniff.ts';
import { urlOf } from '../addresses.ts';
import { patternBits, type ArtPictures } from './blips.ts';
import { colorOf, readColor, withOpacity, type SchemeColor } from './color.ts';
import { presetOfPattern } from './patterns.ts';
import type { ArtProps } from './properties.ts';

export interface LookContext {
  readonly pictures: Pick<ArtPictures, 'id' | 'media'>;
  readonly scheme: SchemeColor;
}

export const SOLID = 0, PATTERN = 1, TEXTURE = 2, PICTURE = 3, SHADE = 4, SHADE_CENTER = 5, SHADE_SHAPE = 6, SHADE_SCALE = 7, SHADE_TITLE = 8, BACKGROUND = 9;
const SHADES: ReadonlySet<number> = new Set([SHADE, SHADE_CENTER, SHADE_SHAPE, SHADE_SCALE, SHADE_TITLE]);
export const EMU = 1;                      // units of sizes
const PIXELS = 2;

export function readFill(props: ArtProps, context: LookContext): Fill {
  const { scheme, pictures } = context, { fillType: type = SOLID } = props;
  const color = withOpacity(colorOf('fillColor', props, scheme), props.fillOpacity);
  if (SHADES.has(type)) return readGradient(props, scheme);
  if (type === PATTERN) {
    const media = pictures.id(props.fillBlip), background = withOpacity(colorOf('fillBackColor', props, scheme), props.fillBackOpacity ?? props.fillOpacity);
    if (media !== undefined) return patternFill(media, color, background, context);
  }
  if (type === TEXTURE || type === PICTURE || type === PATTERN) {
    const media = pictures.id(props.fillBlip);
    if (media !== undefined) {
      return {
        type: 'image', media, ...(type === PICTURE ? {} : { tile: readTile(props, media, context) }),
        rotateWithShape: props.fUseShapeAnchor ?? false,
        ...(props.fillOpacity !== undefined && props.fillOpacity < 1 && { opacity: props.fillOpacity }),
      };
    }
  }
  return { type: 'solid', color };
}

type Color = ReturnType<typeof colorOf>;

export function patternFill(media: string, foreground: Color, background: Color, { pictures }: LookContext): Fill {
  const bits = patternBits(entryOf(pictures.media, media)), preset = bits && presetOfPattern(bits);
  if (preset) return { type: 'pattern', preset, foreground, background };
  return { type: 'image', media, tile: {}, ...(bits && { changes: [{ type: 'duotone', colors: [background, foreground] }] }) }; // one of somebody's own
}

function readTile(props: ArtProps, media: string, { pictures }: LookContext): NonNullable<ImageFill['tile']> {
  const { fillWidth, fillHeight, fillDztype = 0, fillOriginX = 0, fillOriginY = 0 } = props;
  const info = entryOf(pictures.media, media) && sniff(entryOf(pictures.media, media)!.data), unit = fillDztype === EMU ? 12700 : fillDztype === PIXELS ? 1 / 0.75 : 0;
  const scale = (given: number | undefined, pixels: number, dpi = 96): number | undefined => {
    const natural = (pixels / dpi) * 72, ratio = unit && given && natural ? given / unit / natural : 1;
    return Math.abs(ratio - 1) < 0.005 ? undefined : Math.round(ratio * 1000) / 1000;
  };
  const scaleX = info && scale(fillWidth, info.width, info.dpi?.[0]), scaleY = info && scale(fillHeight, info.height, info.dpi?.[1]);
  // The point of the texture that is put on a point of the shape, both from their middle
  const centered = fillOriginX === 0 && fillOriginY === 0 && props.fillShapeOriginX === 0 && props.fillShapeOriginY === 0;
  return { ...(scaleX && { scaleX }), ...(scaleY && { scaleY }), ...(centered && props.fillShapeOriginX !== undefined && { align: 'ctr' }) };
}

// ---- gradients ----

interface Stop { readonly at: number; readonly color: Color }

function readGradient(props: ArtProps, scheme: SchemeColor): Fill {
  const { fillType, fillAngle = 0, fillFocus = 0, fillOpacity = 1, fillBackOpacity = 1 } = props;
  const given = readShadeColors(props, scheme);
  const stops: Stop[] = (given.length ? given : [{ at: 0, color: colorOf('fillColor', props, scheme) }, { at: 1, color: colorOf('fillBackColor', props, scheme) }])
    .map(({ at, color }) => ({ at, color: withOpacity(color, fillOpacity + (fillBackOpacity - fillOpacity) * at) }));
  const focus = Math.max(-100, Math.min(100, fillFocus)) / 100;
  const turning = { rotateWithShape: props.fUseShapeAnchor ?? false }; // without a word on it, unlike in DrawingML, it neither turns nor is mirrored
  if (fillType === SHADE || fillType === SHADE_SCALE) {
    // An angle below zero has the colors the other way round, which only shows where they do not go straight through.
    const [along, angle] = fillAngle < 0 ? [mirrored(focused(mirrored(stops), focus)), 270 - fillAngle] : [focused(stops, focus), 90 - fillAngle];
    return { type: 'gradient', stops: along, angle: ((angle % 360) + 360) % 360, ...(fillType === SHADE_SCALE && { scaled: true }), ...turning };
  }
  const { fillToLeft: left = 0, fillToTop: top = 0, fillToRight: right = 0, fillToBottom: bottom = 0 } = props;
  const center: Insets = { left: round(left), top: round(top), right: round(1 - right), bottom: round(1 - bottom) };
  return { type: 'gradient', stops: focused(stops, focus), path: fillType === SHADE_SHAPE || fillType === SHADE_TITLE ? 'shape' : 'rect', focus: center, ...turning };
}

function readShadeColors({ fillShadeColors: list }: ArtProps, scheme: SchemeColor): Stop[] {
  if (!list || list.size < 8) return [];
  const view = new DataView(list.data.buffer, list.data.byteOffset, list.data.length);
  return Array.from({ length: list.count }, (_, i): Stop => ({
    at: Math.max(0, Math.min(1, round(view.getInt32(i * list.size + 4, true) / 65536))),
    color: readColor(view.getUint32(i * list.size, true), scheme) ?? { rgb: '000000' },
  }));
}

// The focus is where the last color is, between the first at both ends; a negative one has them the other way round.
export function focused(stops: readonly Stop[], focus: number): Stop[] {
  const at = Math.abs(focus), there = focus < 0 ? mirrored(stops) : stops;
  if (at === 1) return [...there];
  if (at === 0) return mirrored(there);
  return [
    ...there.map((stop) => ({ ...stop, at: round(stop.at * at) })),
    ...mirrored(there).slice(1).map((stop) => ({ ...stop, at: round(at + stop.at * (1 - at)) })),
  ];
}

const mirrored = (stops: readonly Stop[]): Stop[] => stops.map(({ at, color }) => ({ at: round(1 - at), color })).reverse();
const round = (value: number): number => Math.round(value * 100_000) / 100_000 || 0;

// ---- pictures ----

export function readImage(props: ArtProps, { pictures, scheme }: LookContext): ImageFill {
  const media = pictures.id(props.pib), linked = ((props.pibFlags ?? 0) & 0x0a) !== 0 && props.pibName;
  const crop: Insets = { left: round(props.cropFromLeft ?? 0), top: round(props.cropFromTop ?? 0), right: round(props.cropFromRight ?? 0), bottom: round(props.cropFromBottom ?? 0) };
  const changes = readChanges(props, scheme);
  return {
    type: 'image', ...(media !== undefined && { media }), ...(linked && { url: urlOf(linked) }),
    ...((crop.left || crop.top || crop.right || crop.bottom) && { crop }),
    ...(props.fillOpacity !== undefined && props.pib !== undefined && props.fFilled !== true && props.fillOpacity < 1 && { opacity: props.fillOpacity }),
    ...(changes.length && { changes }),
  };
}

function readChanges(props: ArtProps, scheme: SchemeColor): ImageChange[] {
  const { pictureContrast = 1, pictureBrightness = 0, pictureTransparent, fPictureGray, fPictureBiLevel } = props;
  const changes: ImageChange[] = [];
  // First, for it is a color of the picture as it is in the file
  if (pictureTransparent !== undefined && pictureTransparent >>> 24 !== 255) {
    const from = colorOf('pictureTransparent', props, scheme);
    changes.push({ type: 'recolor', from, to: withOpacity(from, 0) });
  }
  if (fPictureBiLevel) changes.push({ type: 'threshold', at: 0.5 });
  else if (fPictureGray) changes.push({ type: 'grayscale' });
  // The contrast is a factor: 1 as it is, 0 all gray, 32767 the most. The brightness goes from -0.5 to 0.5.
  const contrast = pictureContrast > 1 ? 1 - 1 / pictureContrast : pictureContrast - 1;
  if (contrast || pictureBrightness) changes.push({ type: 'luminance', brightness: round(Math.max(-1, Math.min(1, pictureBrightness * 2))), contrast: round(contrast) });
  if (props.pictureRecolor !== undefined && props.pictureRecolor >>> 24 !== 255 && !fPictureBiLevel) {
    changes.push({ type: 'duotone', colors: [{ rgb: '000000' }, colorOf('pictureRecolor', props, scheme)] });
  }
  return changes;
}
