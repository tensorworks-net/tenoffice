// The same pages with something else for each text on them, also in patterns and in metafiles; and with a picture for what SVG cannot draw.
import { encodePng } from '../../image/png.ts';
import type { FontNames } from '../../fonts/css.ts';
import { itemBounds } from '../bounds.ts';
import { contextOf, type NewCanvas, scaled, scaleWithin } from '../canvas/layer.ts';
import { paintScene } from '../canvas.ts';
import type { Images, LoadedImage } from '../images.ts';
import type { Item, Page, Paint, Scene, TextItem } from '../scene.ts';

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
export function replaced({ pages, images, fonts, createCanvas }: Drawing, change: (item: TextItem, picture?: () => Item) => readonly Item[]): Pictured {
  const drawn = new Map<string, LoadedImage>();
  const pictureOf = createCanvas && ((item: Item): Item => {
    const bounds = itemBounds(item), scale = FINENESS * scaleWithin({ width: bounds.width * FINENESS, height: bounds.height * FINENESS });
    const canvas = createCanvas(scaled(bounds.width, scale), scaled(bounds.height, scale)), context = contextOf(canvas);
    context.setTransform(canvas.width / bounds.width, 0, 0, canvas.height / bounds.height, 0, 0);
    context.translate(-bounds.x, -bounds.y);
    paintScene(context, [item], { images, fonts, createCanvas });
    const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height), id = `drawn ${drawn.size + 1}`;
    drawn.set(id, { width, height, media: { type: 'image/png', data: encodePng({ width, height, data: new Uint8Array(data) }) } });
    return { type: 'image', image: id, bounds };
  });
  const paint = (paint: Paint): Paint => (paint.type === 'pattern' ? { ...paint, tile: scene(paint.tile) } : paint);
  const scene = (items: Scene): Scene => items.flatMap((item): readonly Item[] => {
    switch (item.type) {
      case 'text': return change(item, pictureOf && (() => pictureOf(item)));
      case 'group': return [{ ...item, items: scene(item.items) }];
      case 'path': return [{ ...item, ...(item.fill && { fill: paint(item.fill) }), ...(item.stroke && { stroke: { ...item.stroke, paint: paint(item.stroke.paint) } }) }];
      case 'image': return [pictureOf && item.filters?.some(({ type }) => type === 'recolor') ? pictureOf(item) : item]; // no filter picks out one color
    }
  });
  const changed = pages.map((page): Page => ({ ...page, scene: scene(page.scene) })), shown = Array.from(images, ([id, image]): [string, LoadedImage] => [id, image.scene ? { ...image, scene: scene(image.scene) } : image]);
  return { pages: changed, images: new Map([...shown, ...drawn]) };
}
