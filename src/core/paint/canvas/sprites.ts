// Frames of a scene in which things move. What is there again in the next frame, the same object, is painted once, on a
// canvas of its own, and from then on that is drawn: moved, turned, scaled, cut or faded as the thing is by now. Where it
// does not move this looks the same; what is scaled is a little less sharp until it has come to rest and is painted anew.
import { intersects, itemBounds, transformRect } from '../bounds.ts';
import type { Images } from '../images.ts';
import { imagesIn, invertMatrix, multiply, type GroupItem, type Item, type Matrix, type Scene } from '../scene.ts';
import { looksOf, newLayer, remembered, scaleWithin } from './layer.ts';
import { matrixOf, type Painter } from './painter.ts';

const seen = new WeakSet<GroupItem>();     // in some frame before

// Films show another picture each time, and what blends does so with what is behind it.
export const mayStand = (item: Item, images: Images | undefined): boolean =>
  !(item.type === 'group' && item.blend) && ![...imagesIn([item])].some((id) => images?.get(id)?.isFilm);

// Whether what is in a group comes as one picture, so that it can be made transparent as it is.
export function isOnePicture({ base, images }: Pick<Painter, 'base' | 'images'>, [item, ...others]: Scene): boolean {
  if (!base || item?.type !== 'group' || others.length) return false;
  return (seen.has(item) && mayStand(item, images)) || (!item.blend && !item.effects?.length && isOnePicture({ base, images }, item.items));
}

// Draws a group in this way if it can be: `draw` paints it the first time.
export function drawSprite(painter: Painter, group: GroupItem, draw: (painter: Painter) => void): boolean {
  const { context, base, images, createCanvas, visible } = painter;
  if (!base || !mayStand(group, images)) return false;
  if (!seen.has(group)) { seen.add(group); return false; }
  const area = itemBounds(group), { x, y, width, height } = transformRect(base, area);
  if (!intersects(area, visible)) return true;
  if (!(width * height <= 2 * context.canvas.width * context.canvas.height)) return false;
  const place = { x: Math.floor(x) - 1, y: Math.floor(y) - 1, width: Math.ceil(width) + 3, height: Math.ceil(height) + 3 }, scale = scaleWithin(place);
  const canvas = remembered(group, ['sprite', ...base, looksOf(painter, [group])].join(' '), (weigh) => {
    const layer = newLayer(createCanvas, place, (inner) => inner.transform(...base))!, { base: _, ...still } = painter;
    weigh(layer.canvas.width * layer.canvas.height);
    draw({ ...still, context: layer.context, visible: area });
    return layer.canvas;
  });
  context.save();
  const isLarge = 4 * place.width * place.height >= context.canvas.width * context.canvas.height;
  context.setTransform(...whole(multiply(matrixOf(context), invertMatrix(base)), isLarge ? 0.5 : 1e-6));
  context.drawImage(canvas, place.x, place.y, canvas.width / scale, canvas.height / scale);
  context.restore();
  return true;
}

// Without the last digits, that would put it between the pixels: there each is mixed from four, which for a whole slide takes
// longer than there is time where no graphics card does it. As large as that is and as fast, half a pixel is not seen.
function whole(matrix: Matrix, off: number): Matrix {
  const round = (value: number, off: number): number => (Math.abs(value - Math.round(value)) <= off ? Math.round(value) : value);
  const [a, b, c, d] = matrix.map((value) => round(value, 1e-6)) as unknown as Matrix, [, , , , e, f] = matrix, by = a === 1 && b === 0 && c === 0 && d === 1 ? off : 1e-6;
  return [a, b, c, d, round(e, by), round(f, by)];
}
