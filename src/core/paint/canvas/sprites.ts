// Frames of a scene in which things move. What is there again in the next frame, the same object, is painted once, on a
// canvas of its own, and from then on that is drawn: moved, turned, scaled, cut or faded as the thing is by now. Where it
// does not move this looks the same; what is scaled is a little less sharp until it has come to rest and is painted anew.
// A picture that stands still takes from there what is just as it would paint it.
import { intersection, intersects, itemBounds, transformRect } from '../bounds.ts';
import type { Images } from '../images.ts';
import { imagesIn, invertMatrix, multiply, type GroupItem, type Item, type Matrix, type PathData, type Rect, type Scene } from '../scene.ts';
import { looksOf, newLayer, remembered, scaleWithin } from './layer.ts';
import { matrixOf, type Painter } from './painter.ts';

const seen = new WeakSet<GroupItem>();     // in some frame before
const last = new WeakMap<GroupItem, string>(); // which of its canvases was made last

// Films show another picture each time, and what blends does so with what is behind it.
export const mayStand = (item: Item, images: Images | undefined): boolean =>
  !(item.type === 'group' && item.blend) && ![...imagesIn([item])].some((id) => images?.get(id)?.isFilm);

// Whether what is in a group comes as one picture, so that it can be made transparent as it is.
export function isOnePicture({ moving, images }: Pick<Painter, 'moving' | 'images'>, [item, ...others]: Scene): boolean {
  if (!moving || item?.type !== 'group' || others.length) return false;
  return (seen.has(item) && mayStand(item, images)) || (!item.blend && !item.effects?.length && isOnePicture({ moving, images }, item.items));
}

// Whether nothing need be cut to show only what is within a clip: a rectangle, in which a picture is drawn as far as it goes
// and over it what is in it anyway. Slides in strips and tiles are many of those, and each clip takes as long as the picture.
export function cutThemselves({ moving, images, base }: Painter, items: Scene, clip: PathData, area: Rect): boolean {
  return moving === true && items.length > 0 && base[1] === 0 && base[2] === 0 && isBox(clip) && items.every((item) =>
    item.type === 'group' ? seen.has(item) && !item.transform && !item.effects?.length && mayStand(item, images) : item.type === 'path' && !item.stroke && holds(area, itemBounds(item)));
}
const isBox = (path: PathData): boolean => path.length === 5 && path[4]![0] === 'Z' && path.slice(0, 4).every((step, i) => {
  const [kind, x, y] = step, [, a, b] = path[(i + 1) % 4]!;
  return kind === (i ? 'L' : 'M') && (i % 2 ? x === a : y === b);
});
const holds = (area: Rect, { x, y, width, height }: Rect): boolean =>
  x >= area.x - 1e-6 && y >= area.y - 1e-6 && x + width <= area.x + area.width + 1e-6 && y + height <= area.y + area.height + 1e-6;

// Draws a group in this way if it can be: `draw` paints it the first time.
export function drawSprite(painter: Painter, group: GroupItem, draw: (painter: Painter) => void): boolean {
  const { context, base, moving, images, createCanvas, visible } = painter;
  if (!(moving || last.has(group)) || !mayStand(group, images)) return false;
  if (!seen.has(group)) { seen.add(group); return false; }
  const key = ['sprite', ...base, looksOf(painter, [group])].join(' ');
  if (!moving && (last.get(group) !== key || !matrixOf(context).every((value, i) => value === base[i]))) return false;
  const area = itemBounds(group), { x, y, width, height } = transformRect(base, area);
  if (!intersects(area, visible)) return true;
  if (!(width * height <= 2 * context.canvas.width * context.canvas.height)) return false;
  const place = { x: Math.floor(x) - 1, y: Math.floor(y) - 1, width: Math.ceil(width) + 3, height: Math.ceil(height) + 3 }, scale = scaleWithin(place);
  const canvas = remembered(group, key, (weigh) => {
    const layer = newLayer(createCanvas, place, (inner) => inner.transform(...base))!;
    weigh(layer.canvas.width * layer.canvas.height);
    last.delete(group);                    // or it would be drawn from itself
    draw({ ...painter, moving: false, isKept: true, isUncut: false, context: layer.context, visible: area });
    last.set(group, key);
    return layer.canvas;
  });
  context.save();
  const isLarge = 4 * place.width * place.height >= context.canvas.width * context.canvas.height;
  context.setTransform(...whole(multiply(matrixOf(context), invertMatrix(base)), isLarge ? 0.5 : 1e-6));
  if (painter.isUncut) {
    const cut = intersection(transformRect(base, intersection(visible, area)), place);
    if (cut.width > 0 && cut.height > 0) context.drawImage(canvas, (cut.x - place.x) * scale, (cut.y - place.y) * scale, cut.width * scale, cut.height * scale, cut.x, cut.y, cut.width, cut.height);
  } else {
    context.drawImage(canvas, place.x, place.y, canvas.width / scale, canvas.height / scale);
  }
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
