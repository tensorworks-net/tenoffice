// A picture and its frame can be different sizes. The crop moves with the
// shape while adjustments run on the pixels of the original image.
import { entryOf } from '../../core/entries.ts';
import { isPng } from '../../core/image/png-header.ts';
import { rectPath, type GroupItem, type ImageFilter, type Rect } from '../../core/paint/scene.ts';
import { pictureClip, type Outline } from '../resolve/geometry.ts';
import type { PageSize } from '../resolve/pages.ts';
import { displayedPicture } from '../resolve/pictures.ts';
import type { SheetView } from '../resolve/sheets.ts';

export function picture(view: SheetView, { scale }: PageSize, outlines: readonly Outline[]): GroupItem | undefined {
  const media = displayedPicture(view.page.common.drawing.media, view.image?.media);
  if (media === undefined) return undefined;
  const { bounds, frame } = pictureBounds(view, scale), clear = fraction(view, 'Transparency');
  if (!(bounds.width > 0 && bounds.height > 0)) return undefined;
  const clip = pictureClip(view, scale, outlines) ?? rectPath(frame);
  if (!clip.length) return undefined;
  const filters = filtersOf(view, media);
  return { type: 'group', clip, clipRule: 'evenodd', items: [{
    type: 'image', image: media, bounds, ...(clear > 0 && { opacity: 1 - clear }), ...(filters.length && { filters }),
  }] };
}

export function pictureBounds(view: SheetView, scale: number): { frame: Rect; bounds: Rect } {
  const width = view.number('Width'), height = view.number('Height'), wide = view.number('ImgWidth', width), high = view.number('ImgHeight', height);
  return {
    frame: { x: 0, y: 0, width: width * scale, height: height * scale },
    bounds: { x: view.number('ImgOffsetX') * scale, y: (height - view.number('ImgOffsetY') - high) * scale, width: wide * scale, height: high * scale },
  };
}

function fraction(view: SheetView, name: string, usual = 0): number {
  const n = view.number(name, usual);
  return n >= 0 && n <= 1 ? n : usual;
}

// The order matters, particularly when smoothing noise before sharpening.
// See the Visio 16 image-property measurements linked from the checklist.
function filtersOf(view: SheetView, media: string): ImageFilter[] {
  const filters: ImageFilter[] = [];
  if (fraction(view, 'Denoise') > 0) {
    const file = entryOf(view.page.common.drawing.media, media);
    // Index order bears no relation to the colors in a palette. Visio
    // leaves most of a paletted bitmap untouched by its noise filter.
    if (!file || file.type !== 'image/gif' && !(isPng(file.data) && file.data[25] === 3)) filters.push({ type: 'median' });
  }
  const blur = fraction(view, 'Blur'), sharp = fraction(view, 'Sharpen');
  if (blur > 0) {
    const kernel: number[] = [];
    for (let i = 0; ; i++) {
      const weight = Math.round((26 - 25 * blur) * Math.exp(-i * i / (128 * blur * blur)));
      if (!weight) break;
      kernel.push(weight);
    }
    if (kernel.length > 1) filters.push({ type: 'convolve', kernel });
  }
  if (sharp > 0) {
    const near = -Math.round(2 + 4 * sharp);
    const kernel = sharp < 0.5 ? [-1, near, 21, near, -1] : [-1, -2, near, 21, near, -2, -1];
    filters.push({ type: 'convolve', kernel });
  }
  const brightness = fraction(view, 'Brightness', 0.5), contrast = fraction(view, 'Contrast', 0.5);
  const gamma = Math.max(1 / 32, view.number('Gamma', 1));
  if (brightness !== 0.5 || contrast !== 0.5 || gamma !== 1) {
    filters.push({ type: 'luminance', brightness: brightness * 2 - 1, contrast: contrast * 2 - 1, gamma, truncate: true });
  }
  return filters;
}
