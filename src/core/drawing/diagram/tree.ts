// Hierarchies: hierRoot puts a box and the groups of those below it together, hierChild the boxes of one group. Every
// tree is laid out at the size its constraints say, around its own root, and the whole is made smaller to fit.
import { changed, type Box } from './boxes.ts';
import { scaleValues, valueOf, within } from './constraints.ts';
import { bounds, shrink, type Overflow } from './place.ts';

export const isTree = ({ algorithm }: Box): boolean => algorithm === 'hierRoot' || algorithm === 'hierChild';
const isLine = ({ algorithm }: Box): boolean => algorithm === 'conn';

// The boxes of a tree that have a size: those that are neither groups nor lines. Placed in the coordinates of `box`.
interface Tree {
  readonly boxes: readonly Box[];
  readonly root?: Box;                     // the one that lines lead to
  readonly stem?: number;                  // where the line to a group is, if not in the middle of its boxes
}

// What the boxes of a tree take that nothing makes smaller.
export function treeSize(box: Box): { readonly width: number; readonly height: number } | undefined {
  const { boxes } = lay(box);
  if (!boxes.length) return undefined;
  const { left, top, right, bottom } = bounds(boxes);
  return { width: right - left, height: bottom - top };
}

export function placeTree(box: Box): Overflow {
  const { boxes } = lay(box);
  if (!boxes.length) return 1;
  const { left, top, right, bottom } = bounds(boxes), fits = Math.min(1, box.width / (right - left), box.height / (bottom - top));
  const x = (box.width - (right - left) * fits) / 2, y = (box.height - (bottom - top) * fits) / 2;
  for (const one of boxes) {
    [one.x, one.y] = [(one.x - left) * fits + x, (one.y - top) * fits + y];
    shrink(one, fits);
  }
  for (const one of [box, ...within(box)]) if (isTree(one) || isLine(one)) { scaleValues(one, fits); one.shrunk *= fits; }
  settle(box, 0, 0);
  return fits;
}

// Groups are where the boxes in them are: from the coordinates of the whole to those of the group around each.
function settle(box: Box, x: number, y: number): void {
  for (const one of box.children) {
    if (isTree(one)) {
      Object.assign(one, { x: 0, y: 0, width: box.width, height: box.height });
      settle(one, x, y);
    } else { one.x -= x; one.y -= y; }
  }
}

const lay = (box: Box): Tree => (box.algorithm === 'hierRoot' ? rooted(box) : box.algorithm === 'hierChild' ? grouped(box) : { boxes: [box], root: asChanged(box) });

// A box in which somebody made something larger or smaller takes the room of that.
function asChanged(box: Box): Box {
  if (box.children.some((one) => changed(one, 'custScaleX') || changed(one, 'custScaleY'))) {
    box.width = Math.max(...box.children.map(({ width }) => width));
    box.height = Math.max(...box.children.map(({ height }) => height));
  }
  return box;
}

const move = (boxes: readonly Box[], x: number, y: number): void => { for (const one of boxes) { one.x += x; one.y += y; } };
const distance = (box: Box, type: string): number => valueOf(box, type) ?? 0;

// ---- a box and what is below it ----

function rooted(box: Box): Tree {
  const { hierAlign = 'tCtrCh' } = box.parameters, [side = 't', way = 'CtrCh'] = [hierAlign[0], hierAlign.slice(1)], across = side === 't' || side === 'b';
  const root = box.children.find((one) => !isTree(one) && !isLine(one));
  const groups = box.children.filter(isTree).map(lay).filter(({ boxes }) => boxes.length);
  if (!root) return { boxes: groups.flatMap(({ boxes }) => boxes) };
  asChanged(root);
  root.x = 0; root.y = 0;
  const gap = distance(box, 'sp'), placed: Box[] = [root];
  // The last group is next to the root: those are the assistants.
  for (const { boxes, stem } of [...groups].reverse()) {
    const all = bounds(placed), own = bounds(boxes), heads = way.endsWith('Des') ? own : bounds(headsOf(boxes, box));
    const middle = (from: number, to: number): number => (from + to) / 2, offset = distance(box, 'alignOff');
    if (across) {
      const x = stem !== undefined ? root.width / 2 - stem : way === 'L' ? root.width * offset - own.left
        : way === 'R' ? root.width * (1 - offset) - own.right : root.width / 2 - middle(heads.left, heads.right);
      move(boxes, x, side === 't' ? all.bottom + gap - own.top : all.top - gap - own.bottom);
    } else {
      const y = stem !== undefined ? root.height / 2 - stem : way === 'T' ? root.height * offset - own.top
        : way === 'B' ? root.height * (1 - offset) - own.bottom : root.height / 2 - middle(heads.top, heads.bottom);
      move(boxes, side === 'l' ? all.right + gap - own.left : all.left - gap - own.right, y);
    }
    placed.push(...boxes);
  }
  return { boxes: placed, root };
}

// The roots of the trees right below.
const headsOf = (boxes: readonly Box[], around: Box): readonly Box[] => {
  const heads = boxes.filter((one) => one.parent?.algorithm === 'hierRoot' ? one.parent.parent?.parent === around : one.parent?.parent === around);
  return heads.length ? heads : boxes;
};

// ---- those of one group ----

function grouped(box: Box): Tree {
  const { linDir = 'fromL', secLinDir, chAlign = linDir === 'fromT' || linDir === 'fromB' ? 'l' : 't' } = box.parameters;
  const trees = box.children.filter((one) => !isLine(one)).map(lay).filter(({ boxes }) => boxes.length), apart = distance(box, 'sibSp');
  const down = linDir === 'fromT' || linDir === 'fromB', back = linDir === 'fromR' || linDir === 'fromB', placed: Box[] = [];
  if (secLinDir && secLinDir !== 'none') return pairs(trees, apart, box.values.get('secSibSp') ?? apart, down, back, secLinDir === 'fromR' || secLinDir === 'fromB');
  for (const { boxes, root } of trees) {
    const own = bounds(root ? [root] : boxes);
    // Level with each other by their roots.
    if (down) move(boxes, chAlign === 'r' ? -own.right : chAlign === 'ctr' ? -(own.left + own.right) / 2 : -own.left, 0);
    else move(boxes, 0, chAlign === 'b' ? -own.bottom : chAlign === 'ctr' ? -(own.top + own.bottom) / 2 : -own.top);
    if (placed.length) {
      const by = clearance(placed, boxes, apart, down, back);
      move(boxes, down ? 0 : by, down ? by : 0);
    }
    placed.push(...boxes);
  }
  return { boxes: placed };
}

// How far a tree has to go to keep its distance from all that is beside it already: side by side they come as near to
// each other as the boxes at each height allow, one below the other they do not reach into each other.
function clearance(placed: readonly Box[], boxes: readonly Box[], apart: number, down: boolean, back: boolean): number {
  if (!down) {
    const distances = boxes.flatMap((one) => placed.filter(({ y, height }) => y < one.y + one.height && one.y < y + height)
      .map((other) => (back ? other.x - apart - one.x - one.width : other.x + other.width + apart - one.x)));
    if (distances.length) return back ? Math.min(...distances) : Math.max(...distances);
  }
  const side = (one: Box): readonly [from: number, to: number] => (down ? [one.y, one.y + one.height] : [one.x, one.x + one.width]);
  const [there, here] = [placed.map(side), boxes.map(side)], first = (sides: typeof here): number => Math.min(...sides.map(([from]) => from));
  const last = (sides: typeof here): number => Math.max(...sides.map(([, to]) => to));
  return back ? first(there) - apart - last(here) : last(there) + apart - first(here);
}

// Two by two, one on each side of the line that comes from the root: assistants, and children that hang on both sides.
// `down` if that line goes across, and the two are one above the other.
function pairs(trees: readonly Tree[], apart: number, between: number, down: boolean, back: boolean, backwards: boolean): Tree {
  const placed: Box[] = [];
  let at = 0;                              // how far along the line there is something
  for (let i = 0; i < trees.length; i += 2) {
    let end = at;
    trees.slice(i, i + 2).forEach(({ boxes }, second) => {
      const { left, top, right, bottom } = bounds(boxes), isFirst = (second === 0) !== back;
      const [from, to, start, stop] = down ? [top, bottom, left, right] : [left, right, top, bottom];
      const aside = isFirst ? -apart / 2 - to : apart / 2 - from, along = backwards ? -at - stop : at - start;
      move(boxes, down ? along : aside, down ? aside : along);
      end = Math.max(end, at + stop - start);
      placed.push(...boxes);
    });
    at = end + between;
  }
  return { boxes: placed, stem: 0 };
}
