// Frames of a scene in which things move. What is there again in the next frame, the same object, is painted once, on a
// canvas of its own, and from then on that is drawn: moved, turned, scaled, cut or faded as the thing is by now. Where it
// does not move this looks the same. What grows is painted again, twice as large, whenever its canvas has become too small, and what
// shrinks half as large; so it is a little less sharp than at rest, but never in steps.
// A picture that stands still takes from there what is just as it would paint it.
import { intersection, intersects, itemBounds, transformRect } from '../bounds.ts';
import type { Images } from '../images.ts';
import { imagesIn, invertMatrix, multiply, type GroupItem, type Item, type Matrix, type PathData, type Rect, type Scene } from '../scene.ts';
import { isBox } from './cut.ts';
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
const holds = (area: Rect, { x, y, width, height }: Rect): boolean =>
  x >= area.x - 1e-6 && y >= area.y - 1e-6 && x + width <= area.x + area.width + 1e-6 && y + height <= area.y + area.height + 1e-6;

// Draws a group in this way if it can be: `draw` paints it the first time.
export function drawSprite(painter: Painter, group: GroupItem, draw: (painter: Painter) => void): boolean {
  const { context, base, page, moving, images, createCanvas, visible } = painter;
  if (!(moving || last.has(group)) || !mayStand(group, images)) return false;
  if (!seen.has(group)) { seen.add(group); return false; }
  if (isPlain(group)) return false;
  const now = matrixOf(context), area = itemBounds(group), size = moving ? sizeFor(now, base, area, page.width * page.height) : 1;
  const key = ['sprite', size, ...base, looksOf(painter, [group])].join(' ');
  if (!moving && (last.get(group) !== key || !now.every((value, i) => value === base[i]))) return false;
  if (!intersects(area, visible)) return true;
  if (!size) return false;
  const own = multiply([size, 0, 0, size, 0, 0], base), { x, y, width, height } = transformRect(own, area);
  const place = { x: Math.floor(x) - 1, y: Math.floor(y) - 1, width: Math.ceil(width) + 3, height: Math.ceil(height) + 3 }, scale = scaleWithin(place);
  const canvas = remembered(group, key, (weigh) => {
    const layer = newLayer(createCanvas, place, (inner) => inner.transform(...own))!;
    weigh(layer.canvas.width * layer.canvas.height);
    last.delete(group);                    // or it would be drawn from itself
    draw({ ...painter, moving: false, isKept: true, isUncut: false, context: layer.context, visible: area });
    if (size === 1) last.set(group, key);
    return layer.canvas;
  });
  context.save();
  const isLarge = 4 * place.width * place.height >= context.canvas.width * context.canvas.height;
  context.setTransform(...whole(multiply(now, invertMatrix(own)), isLarge ? 0.5 : 1e-6));
  if (painter.isUncut) {
    const cut = intersection(transformRect(own, intersection(visible, area)), place);
    if (cut.width > 0 && cut.height > 0) context.drawImage(canvas, (cut.x - place.x) * scale, (cut.y - place.y) * scale, cut.width * scale, cut.height * scale, cut.x, cut.y, cut.width, cut.height);
  } else {
    context.drawImage(canvas, place.x, place.y, canvas.width / scale, canvas.height / scale);
  }
  context.restore();
  return true;
}

// What is painted sooner than a picture of it is put down, and is sharp at any size: areas of one color. Not boxes, which may be a
// slide that another pushes away: between the pixels there would be a line where they meet.
const PLAIN = 2000;                        // steps of a path
const isPlain = ({ items: [item, ...others], effects, clip }: GroupItem): boolean => !others.length && !effects?.length && !clip
  && (item?.type === 'path' ? !item.stroke && item.fill?.type === 'solid' && item.path.length <= PLAIN && !isBox(item.path) : item?.type === 'group' && !item.blend && isPlain(item));

// How large the canvas of a thing is to be, 1 being the size that it has in the scene: the next power of two, so that it is drawn at
// half its size at least and hardly larger than it is; but if it grows, not of more pixels than there are to see, or than anybody can
// tell from fewer while it moves. 0: it has far more than there are to see as it is.
const LEAST = 1 / 64, NEARLY = 0.25, MOST = 1 << 22;
function sizeFor(now: Matrix, base: Matrix, area: Rect, pixels: number): number {
  const { width, height } = transformRect(base, area), own = width * height, wanted = Math.max(LEAST, 2 ** Math.ceil(Math.log2(lengthOf(now) / lengthOf(base)) - NEARLY));
  if (wanted > 1 && own < Math.min(pixels, MOST)) return Math.min(wanted, Math.sqrt(Math.min(pixels, MOST) / own));
  const size = Math.min(wanted, 1);
  return own * size * size <= 2 * pixels ? size : 0;
}
const lengthOf = ([a, b, c, d]: Matrix): number => Math.max(Math.hypot(a, b), Math.hypot(c, d)); // the longer side of what was a square

// Without the last digits, that would put it between the pixels: there each is mixed from four, which for a whole slide takes
// longer than there is time where no graphics card does it. As large as that is and as fast, half a pixel is not seen.
function whole(matrix: Matrix, off: number): Matrix {
  const round = (value: number, off: number): number => (Math.abs(value - Math.round(value)) <= off ? Math.round(value) : value);
  const [a, b, c, d] = matrix.map((value) => round(value, 1e-6)) as unknown as Matrix, [, , , , e, f] = matrix, by = a === 1 && b === 0 && c === 0 && d === 1 ? off : 1e-6;
  return [a, b, c, d, round(e, by), round(f, by)];
}
