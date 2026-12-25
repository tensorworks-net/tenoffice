// Pictures recolored: DrawingML's changes to a picture, worked out pixel by pixel.
import type { ImageFilter, ImageItem } from '../scene.ts';
import type { LoadedImage } from '../images.ts';
import { filterPixels } from '../filters.ts';
import { paint } from '../canvas.ts';
import { contextOf } from './layer.ts';
import type { Painter } from './painter.ts';

type Source = CanvasImageSource & { readonly width: number; readonly height: number };

const filtered = new WeakMap<LoadedImage, Map<string, Source>>();

// The picture with the item's filters applied, remembered with the picture. One that is a scene is drawn first, at
// the size it is needed.
export function filteredImage(painter: Painter, image: LoadedImage, { filters = [], bounds }: ImageItem, scale: number): Source | undefined {
  if (!filters.length) return image.source;
  const grow = image.scene ? Math.ceil((bounds.width * scale) / image.width) : 1;
  const key = JSON.stringify([grow, filters]);
  let versions = filtered.get(image);
  if (!versions) filtered.set(image, versions = new Map());
  let result = versions.get(key);
  if (!result) versions.set(key, result = apply(painter, image, filters, grow));
  return result;
}

function apply(painter: Painter, { source, scene = [], width, height }: LoadedImage, filters: readonly ImageFilter[], grow: number): Source {
  const canvas = painter.createCanvas(width * grow, height * grow), context = contextOf(canvas);
  if (source) context.drawImage(source, 0, 0, canvas.width, canvas.height);
  else {
    context.scale(grow, grow);
    paint({ ...painter, context, visible: { x: 0, y: 0, width, height } }, scene);
  }
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  filterPixels(pixels.data, filters);
  context.putImageData(pixels, 0, 0);
  return canvas;
}
