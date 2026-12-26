// Places to fill in, on a page that is drawn already: what is in each of them is put into a group that says so (`Field`).
import { itemBounds, NOWHERE, transformRect, union } from './bounds.ts';
import { type Field, type GroupItem, IDENTITY, invertMatrix, type Item, type Matrix, multiply, type Rect, type Scene } from './scene.ts';

export interface FieldPlace {
  readonly field: Omit<Field, 'other'>;    // its bounds are those on the page
  readonly reach?: number;                 // how far to the right it may go if there is nothing else
  readonly other?: (items: Scene, matrix: Matrix) => Scene; // of a box: what is drawn in it, as it would be otherwise. The matrix leads from there to the page
}

export function withFields(scene: Scene, places: readonly FieldPlace[]): Scene {
  if (!places.length) return scene;
  const open = new Set(places), boxes = places.some(({ reach }) => reach !== undefined) ? [...leavesOf(scene, IDENTITY)] : [];
  const wide = new Map(places.map((place) => [place, reaching(place, boxes)]));

  function within(items: Scene, matrix: Matrix): Scene {
    const found = new Map<FieldPlace, Item[]>(), out: (Item | FieldPlace)[] = [];
    let isSame = true;
    for (const item of items) {
      const bounds = transformRect(matrix, boxOf(item)), place = open.size ? [...open].find((place) => holds(place.field.bounds, bounds)) : undefined;
      // What has a name in the structure of the document keeps it, and the place is within.
      if (place && !(item.type === 'group' && item.tag && item.tag.role !== 'Figure')) {
        const known = found.get(place);
        if (known) known.push(item);
        else { found.set(place, [item]); out.push(place); }
        isSame = false;
      } else if (item.type === 'group' && [...open].some((place) => touches(place.field.bounds, bounds))) {
        const inner = within(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
        if (inner !== item.items) isSame = false;
        out.push(inner === item.items ? item : { ...item, items: inner });
      } else out.push(item);
    }
    if (isSame) return items;
    return out.map((item): Item => {
      if ('type' in item) return item;
      open.delete(item);
      return groupFor(item, found.get(item)!, wide.get(item)!, matrix);
    });
  }

  const drawn = within(scene, IDENTITY);
  return open.size ? [...drawn, ...Array.from(open, (place) => groupFor(place, [], wide.get(place)!, IDENTITY))] : drawn; // nothing is in these
}

const groupFor = ({ field, other }: FieldPlace, items: Scene, bounds: Rect, matrix: Matrix): GroupItem =>
  ({ type: 'group', items, field: { ...field, bounds: transformRect(invertMatrix(matrix), bounds), ...(other && { other: other(items, matrix) }) } });

// Of a text only what its letters take up, not where they could reach.
const boxOf = (item: Item): Rect => (item.type === 'text' ? { x: item.x, y: item.y - 0.8 * item.font.size, width: item.width, height: item.font.size } : itemBounds(item));

const SLACK = 2;                           // points: letters reach beyond their places

const holds = (place: Rect, { x, y, width, height }: Rect): boolean => {
  const middle = [x + width / 2, y + height / 2] as const;
  return width >= 0 && height >= 0 && x >= place.x - SLACK && x + width <= place.x + place.width + SLACK && middle[0] <= place.x + place.width && middle[1] >= place.y && middle[1] <= place.y + place.height;
};
const touches = (a: Rect, b: Rect): boolean => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;

// As far as there is room beside it.
function reaching({ field: { bounds }, reach }: FieldPlace, boxes: readonly Rect[]): Rect {
  const { x, y, width, height } = bounds, right = x + width;
  if (reach === undefined || reach <= right) return bounds;
  const beside = boxes.filter((box) => box.x >= right - SLACK && box.x < reach && box.y < y + height && box.y + box.height > y).map((box) => box.x - SLACK);
  return { ...bounds, width: Math.max(width, Math.min(reach, ...beside) - x) };
}

function* leavesOf(scene: Scene, matrix: Matrix): Generator<Rect> {
  for (const item of scene) {
    if (item.type === 'group') yield* leavesOf(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
    else if (item.type !== 'text' || item.text.trim()) yield transformRect(matrix, boxOf(item));
  }
}

export const around = (rects: readonly Rect[]): Rect => rects.reduce(union, NOWHERE);
