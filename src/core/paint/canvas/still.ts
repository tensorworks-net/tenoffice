// One picture after another of nearly the same scene, as while somebody drags one shape of a thousand or writes in it. If that takes
// long, what stays as it was is drawn once on canvases of its own, what is below the change and what is above it, and from then on
// they are put down whole. It looks the same as if all had been drawn anew. So it is inside a group of which only a part
// changes, as a table in one cell of which somebody writes. What has only been moved, a thousand shapes at once, is put down where it is
// now: a canvas goes by whole pixels, so it may be up to half of one beside its place, until the same scene is drawn once more.
import { equal } from '../../equal.ts';
import { sceneBounds } from '../bounds.ts';
import { IDENTITY, type GroupItem, type Item, type Matrix, type Rect, type Scene } from '../scene.ts';
import { composite, layerOf } from './layer.ts';
import { matrixOf, type Painter } from './painter.ts';
import { mayStand } from './sprites.ts';

export interface Shown {
  readonly scene: Scene;
  readonly still: readonly Piece[];        // those that have a canvas, in their order
  readonly inside: ReadonlyMap<number, Shown>; // the groups in it that are drawn in this way, by their places
  readonly took: number;                   // milliseconds
  readonly isRough: boolean;               // something is not quite at its place
}
// Items in a row, as they were when their canvas was drawn.
interface Piece { readonly items: Scene; readonly area: Rect }
type Shift = readonly [x: number, y: number];
// Draws a scene, and what is in its groups by `inside`, if that is given.
type Paint = (painter: Painter, scene: Scene, inside?: (painter: Painter, items: Scene) => void) => void;

const SLOW = 5;                            // milliseconds: a third of a frame
const MOST = 3;                            // so many canvases as large as the page: below, between and above
const ROOM = 2;                            // and so much larger one may be, or what is moved into the page would not be on it

export function paintAfter(painter: Painter, given: Scene, before: Shown | undefined, paint: Paint, slow = SLOW): Shown {
  const scene = before ? asBefore(given, before.scene) : given, inside = new Map<number, Shown>();
  const isAgain = before?.isRough === true && scene.length === before.scene.length && scene.every((item, i) => item === before.scene[i]);
  const old = before?.still ?? [];
  let parts = partsOf(scene, old), isRough = false, took = 0;
  const isSlow = before !== undefined && (before.took > slow || parts.filter(({ piece }) => piece).length < old.length);
  if (isSlow) {
    const there = new Set(before.scene), shiftAt = (i: number): Shift | undefined => (mayStand(scene[i]!, painter.images) ? there.has(scene[i]!) ? HERE : shiftOf(scene[i]!, before.scene[i]) : undefined);
    const drawn = parts.flatMap(({ from, items, piece }) => (piece ? [] : items.map((item, i) => ({ size: sizeOf(item), stays: shiftAt(from + i) }))));
    // Most of it, by their number or by what there is to draw.
    if ([1, 0].some((least) => sum(drawn.map(({ size, stays }) => (stays ? 1 : -1) * (least || size))) > 0)) parts = partsOf(scene, stillIn(scene, shiftAt, parts, old));
  }
  if (isAgain) parts = parts.map((part) => (part.piece && part.by && !isWhole(offset(painter, part.by)) ? { from: part.from, items: part.items, piece: pieceOf(part.items) } : part));
  for (const { from, items, piece, by = HERE } of parts) {
    if (piece) {
      const layer = layerOf(painter, { of: piece.items, as: 'still', shown: piece.items, area: piece.area, room: ROOM }, (inner) => { paint(inner, piece.items); }), isHere = !by[0] && !by[1];
      if (layer ? isHere || layer.isWhole : isHere) {
        const at = offset(painter, by), [x, y] = at.map(Math.round);
        isRough ||= !isWhole(at);
        if (layer) composite(painter.context, { ...layer, x: layer.x + x!, y: layer.y + y! });
        continue;
      }
    }
    const begin = performance.now();
    for (const [i, item] of items.entries()) {
      const at = from + i, was = before?.scene[at], known = before?.inside.get(at);
      if (!isGroup(item) || !isGroup(was) || !(known ?? (isSlow && item !== was)) || !equal(item.transform, was.transform)) paint(painter, [item]);
      else {
        paint(painter, [item], (inner, items) => {
          const shown = paintAfter(inner, items, known ?? { scene: was.items, still: [], inside: new Map(), took: 0, isRough: false }, paint, slow);
          inside.set(at, shown);
          isRough ||= shown.isRough;
        });
      }
    }
    took += performance.now() - begin;
  }
  return { scene, still: parts.flatMap(({ piece }) => piece ?? []), inside, took, isRough };
}
const HERE: Shift = [0, 0], EXACT = 0.01;  // pixels
// In pixels of the canvas.
function offset({ context }: Painter, [x, y]: Shift): Shift {
  const [a, b, c, d] = matrixOf(context);
  return [a * x + c * y, b * x + d * y];
}
const isWhole = (offset: Shift): boolean => offset.every((value) => Math.abs(value - Math.round(value)) <= EXACT);
const pieceOf = (items: Scene): Piece => ({ items, area: sceneBounds(items) });
const sum = (values: readonly number[]): number => values.reduce((all, value) => all + value, 0);
// About how much there is to draw.
const sizeOf = (item: Item): number => (isGroup(item) ? sum(item.items.map((inner) => (inner.type === 'path' ? inner.path.length / 5 : 1))) : 1);

// What a group looks like besides its items. The rest says what is shown, not how.
type Look = Exclude<keyof GroupItem, 'type' | 'items' | 'tag' | 'link' | 'field' | 'source' | 'isLasting'>;
const LOOKS = Object.keys({ transform: 0, clip: 0, clipRule: 0, opacity: 0, effects: 0, blend: 0 } satisfies Record<Look, 0>) as Look[];
const isGroup = (item: Item | undefined): item is GroupItem => item?.type === 'group';

// What looks the same as at the same place before is the object that it was, whose canvases are kept.
function asBefore(scene: Scene, before: Scene): Scene {
  const there = new Set(before);
  return scene.map((item, i) => (!there.has(item) && isAlike(item, before[i]) ? before[i]! : item));
}
function isAlike(item: Item, other: Item | undefined): boolean {
  if (item === other) return true;
  if (!isGroup(item) || !isGroup(other)) return equal(item, other);
  return item.items.length === other.items.length && LOOKS.every((key) => equal(item[key], other[key])) && item.items.every((inner, i) => isAlike(inner, other.items[i]));
}

// How far an item is from another one that is the same but for its place.
function shiftOf(item: Item, old: Item | undefined): Shift | undefined {
  if (item === old) return HERE;
  if (!isGroup(item) || !isGroup(old) || item.items !== old.items || !LOOKS.every((key) => key === 'transform' || equal(item[key], old[key]))) return undefined;
  const now: Matrix = item.transform ?? IDENTITY, then: Matrix = old.transform ?? IDENTITY;
  return [0, 1, 2, 3].every((i) => now[i] === then[i]) ? [now[4] - then[4], now[5] - then[5]] : undefined;
}
const isSame = ([ax, ay]: Shift, [bx, by]: Shift): boolean => Math.abs(ax - bx) < 1e-6 && Math.abs(ay - by) < 1e-6;
// The same for some in a row that have all been moved together.
function shiftOfAll(items: Scene, old: Scene): Shift | undefined {
  const first = items.length === old.length && items[0] ? shiftOf(items[0], old[0]) : undefined;
  return first && items.every((item, i) => { const own = shiftOf(item, old[i]); return own && isSame(own, first); }) ? first : undefined;
}

interface Part { readonly from: number; readonly items: Scene; readonly piece?: Piece; readonly by?: Shift }
function partsOf(scene: Scene, still: readonly Piece[]): Part[] {
  const parts: Part[] = [], drawn = (from: number, to: number): void => { if (from < to) parts.push({ from, items: scene.slice(from, to) }); };
  let at = 0;
  for (const piece of still) {
    const { length } = piece.items, from = scene.findIndex((item, i) => i >= at && shiftOf(item, piece.items[0])), items = from < 0 ? [] : scene.slice(from, from + length), by = shiftOfAll(items, piece.items);
    if (!by) continue;
    drawn(at, from);
    parts.push({ from, items, piece, by });
    at = from + length;
  }
  drawn(at, scene.length);
  return parts;
}

// The largest pieces that stay as they are, or are moved as one. Those that there are remain, for to draw them anew takes time, unless
// longer ones would have much more on them.
function stillIn(scene: Scene, shiftAt: (at: number) => Shift | undefined, parts: readonly Part[], before: readonly Piece[]): readonly Piece[] {
  const all = largest(runsIn(scene, 0, shiftAt)), some = largest(parts.flatMap(({ from, items, piece }) => (piece ? [{ from, items, piece }] : runsIn(items, from, shiftAt))));
  return (sizeOfAll(all) > MORE * sizeOfAll(some) ? all : some).map(({ items, piece }) => piece ?? before.find((known) => shiftOfAll(items, known.items)) ?? pieceOf(items));
}
const MORE = 1.1;

type Run = Pick<Part, 'from' | 'items' | 'piece'>;
// A background stays when all that is on it is moved.
function runsIn(items: Scene, from: number, shiftAt: (at: number) => Shift | undefined): Run[] {
  const runs: { from: number; items: Item[] }[] = [];
  let last: Shift | undefined;
  for (const [i, item] of items.entries()) {
    const shift = shiftAt(from + i);
    if (shift && last && isSame(shift, last) && !(from + i === 1 && !isGroup(items[0]))) runs.at(-1)!.items.push(item);
    else if (shift) runs.push({ from: from + i, items: [item] });
    last = shift;
  }
  return runs;
}
const sizeOfAll = (runs: readonly Run[]): number => sum(runs.flatMap(({ items }) => items.map(sizeOf)));
const largest = (runs: readonly Run[]): readonly Run[] =>
  runs.map((run) => ({ run, size: sizeOfAll([run]) })).sort((a, b) => b.size - a.size).slice(0, MOST).map(({ run }) => run).sort((a, b) => a.from - b.from);
