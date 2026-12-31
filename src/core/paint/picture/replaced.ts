// The same pages with something else for each text on them, also in patterns and in metafiles; and with a picture for what SVG cannot draw.
import { decodePng, encodePng, isPng } from '../../image/png.ts';
import type { Raster } from '../../image/raster.ts';
import type { FontNames } from '../../fonts/css.ts';
import { itemBounds } from '../bounds.ts';
import { contextOf, type NewCanvas, offscreen, scaled, scaleWithin } from '../canvas/layer.ts';
import { paintScene } from '../canvas.ts';
import { filterPixels } from '../filters.ts';
import type { Images, LoadedImage } from '../images.ts';
import type { ImageItem, Item, Page, Paint, Scene, TextItem } from '../scene.ts';

export interface Pictured {
  readonly pages: readonly Page[];
  readonly images: Images;                 // some of which have text themselves
}
interface Drawing extends Pictured {
  readonly fonts?: FontNames;
  readonly createCanvas?: NewCanvas;
}

const FINENESS = 4;                        // pixels for a point, of what is drawn as a picture

// `picture` draws the text as it is. There is none without a canvas.
export function replaced({ pages, images, fonts, createCanvas = offscreen() }: Drawing, change: (item: TextItem, picture?: () => Item) => readonly Item[]): Pictured {
  const drawn = new Map<string, LoadedImage>(), filtered = new Map<string, string>();
  let serial = 0;
  const remember = (raster: Raster): string => {
    let id: string;
    do id = `drawn ${++serial}`; while (images.has(id));
    drawn.set(id, { width: raster.width, height: raster.height, media: { type: 'image/png', data: encodePng(raster) } });
    return id;
  };
  const pictureOf = createCanvas && ((item: Item): Item => {
    const bounds = itemBounds(item), scale = FINENESS * scaleWithin({ width: bounds.width * FINENESS, height: bounds.height * FINENESS });
    const canvas = createCanvas(scaled(bounds.width, scale), scaled(bounds.height, scale)), context = contextOf(canvas);
    context.setTransform(canvas.width / bounds.width, 0, 0, canvas.height / bounds.height, 0, 0);
    context.translate(-bounds.x, -bounds.y);
    paintScene(context, [item], { images, fonts, createCanvas });
    return { type: 'image', image: remember(pixelsIn(context.getImageData(0, 0, canvas.width, canvas.height))), bounds };
  });
  // A neighborhood is in the stored bitmap. Process it once at that size,
  // even if the page uses several different crops or enlargements.
  const imageOf = (item: ImageItem): Item => {
    const { filters, ...placed } = item;
    if (!filters?.some(({ type }) => type === 'recolor' || type === 'median' || type === 'convolve')) return item;
    const image = images.get(item.image);
    if (!image) return item;
    if (image.scene) return pictureOf?.(item) ?? item;
    const key = JSON.stringify([item.image, filters]);
    let id = filtered.get(key);
    if (!id) {
      const raster = pixelsOf(image, createCanvas);
      if (!raster) return item;
      filterPixels(raster.data, filters, raster.width);
      id = remember(raster);
      filtered.set(key, id);
    }
    return { ...placed, image: id };
  };
  const paint = (paint: Paint): Paint => (paint.type === 'pattern' ? { ...paint, tile: scene(paint.tile) } : paint);
  const scene = (items: Scene): Scene => items.flatMap((item): readonly Item[] => {
    switch (item.type) {
      case 'text': return change(item, pictureOf && (() => pictureOf(item)));
      case 'group': return [{ ...item, items: scene(item.items) }];
      case 'path': return [{ ...item, ...(item.fill && { fill: paint(item.fill) }), ...(item.stroke && { stroke: { ...item.stroke, paint: paint(item.stroke.paint) } }) }];
      case 'image': return [imageOf(item)];
    }
  });
  const changed = pages.map((page): Page => ({ ...page, scene: scene(page.scene) })), shown = Array.from(images, ([id, image]): [string, LoadedImage] => [id, image.scene ? { ...image, scene: scene(image.scene) } : image]);
  return { pages: changed, images: new Map([...shown, ...drawn]) };
}

const pixelsIn = ({ width, height, data }: ImageData): Raster => ({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });

function pixelsOf(image: LoadedImage, createCanvas?: NewCanvas): Raster | undefined {
  if (image.source && createCanvas) {
    const scale = scaleWithin(image), width = scaled(image.width, scale), height = scaled(image.height, scale);
    const context = contextOf(createCanvas(width, height));
    context.drawImage(image.source, 0, 0, width, height);
    return pixelsIn(context.getImageData(0, 0, width, height));
  }
  if (isPng(image.media.data)) {
    try { return decodePng(image.media.data); } catch { /* a damaged picture */ }
  }
  return undefined;
}
