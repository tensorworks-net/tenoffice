// Pictures recolored: DrawingML's changes to a picture, worked out pixel by pixel.
import type { ImageFilter, ImageItem } from '../scene.ts';
import type { LoadedImage } from '../images.ts';
import { filterPixels } from '../filters.ts';
import { paint } from '../canvas.ts';
import { type Canvas, contextOf, remembered } from './layer.ts';
import type { Painter } from './painter.ts';

type Source = CanvasImageSource & { readonly width: number; readonly height: number };

// The picture with the item's filters applied. One that is a scene is drawn first, at the size it is needed.
export function filteredImage(painter: Painter, image: LoadedImage, { filters = [], bounds }: ImageItem, scale: number): Source | undefined {
  if (!filters.length) return image.source;
  const grow = image.scene ? Math.ceil((bounds.width * scale) / image.width) : 1;
  return remembered(image, JSON.stringify([grow, filters]), (weigh) => {
    const canvas = apply(painter, image, filters, grow);
    weigh(canvas.width * canvas.height);
    return canvas;
  });
}

function apply(painter: Painter, { source, scene = [], width, height }: LoadedImage, filters: readonly ImageFilter[], grow: number): Canvas {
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
