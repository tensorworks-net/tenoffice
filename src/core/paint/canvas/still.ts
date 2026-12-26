// One picture after another of nearly the same scene, as while somebody drags one shape of a thousand or writes in it. If that takes
// long, what stays as it was is drawn once on canvases of its own, what is below the change and what is above it, and from then on
// they are put down whole. It looks the same as if all had been drawn anew. So it is inside a group of which only a part
// changes, as a table in one cell of which somebody writes.
import { equal } from '../../equal.ts';
import { sceneBounds } from '../bounds.ts';
import type { GroupItem, Item, Scene } from '../scene.ts';
import { composite, layerOf } from './layer.ts';
import type { Painter } from './painter.ts';
import { mayStand } from './sprites.ts';

export interface Shown {
  readonly scene: Scene;
  readonly still: readonly Scene[];        // pieces of it that have a canvas, in their order
  readonly inside: ReadonlyMap<number, Shown>; // the groups in it that are drawn in this way, by their places
  readonly took: number;                   // milliseconds
}
// Draws a scene, and what is in its groups by `inside`, if that is given.
type Paint = (painter: Painter, scene: Scene, inside?: (painter: Painter, items: Scene) => void) => void;

const SLOW = 5;                            // milliseconds: a third of a frame
const MOST = 3;                            // so many canvases as large as the page: below, between and above

export function paintAfter(painter: Painter, given: Scene, before: Shown | undefined, paint: Paint, slow = SLOW): Shown {
  const begin = performance.now(), scene = before ? asBefore(given, before.scene) : given, isSlow = before !== undefined && before.took > slow, inside = new Map<number, Shown>();
  let still = before?.still ?? [], parts = partsOf(scene, still);
  if (isSlow) {
    const there = new Set(before.scene), stays = (item: Item): boolean => there.has(item) && mayStand(item, painter.images);
    const drawn = parts.flatMap(({ items, isStill }) => (isStill ? [] : items));
    if (drawn.filter(stays).length * 2 > drawn.length) parts = partsOf(scene, still = stillIn(scene, stays, still));
  }
  for (const { from, items, isStill } of parts) {
    const layer = isStill ? layerOf(painter, { of: items, as: 'still', shown: items, area: sceneBounds(items) }, (inner) => { paint(inner, items); }) : undefined;
    if (layer) composite(painter.context, layer);
    else if (!isStill) {
      for (const [i, item] of items.entries()) {
        const at = from + i, old = before?.scene[at], known = before?.inside.get(at);
        if (!isGroup(item) || !isGroup(old) || !(known ?? (isSlow && item !== old)) || !equal(item.transform, old.transform)) paint(painter, [item]);
        else paint(painter, [item], (inner, items) => { inside.set(at, paintAfter(inner, items, known ?? { scene: old.items, still: [], inside: new Map(), took: 0 }, paint, slow)); });
      }
    }
  }
  return { scene, still, inside, took: performance.now() - begin };
}

// What a group looks like besides its items. The rest says what is shown, not how.
type Look = Exclude<keyof GroupItem, 'type' | 'items' | 'tag' | 'link' | 'field' | 'source'>;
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

interface Part { readonly from: number; readonly items: Scene; readonly isStill: boolean }
function partsOf(scene: Scene, still: readonly Scene[]): Part[] {
  const parts: Part[] = [], drawn = (from: number, to: number): void => { if (from < to) parts.push({ from, items: scene.slice(from, to), isStill: false }); };
  let at = 0;
  for (const items of still) {
    const from = scene.indexOf(items[0]!, at);
    if (from < 0 || items.some((item, i) => scene[from + i] !== item)) continue;
    drawn(at, from);
    parts.push({ from, items, isStill: true });
    at = from + items.length;
  }
  drawn(at, scene.length);
  return parts;
}

// The longest pieces of which all stays. One that there was before is the same object, and so has its canvas.
function stillIn(scene: Scene, stays: (item: Item) => boolean, before: readonly Scene[]): readonly Scene[] {
  const pieces: Item[][] = [[]];
  for (const item of scene) {
    if (stays(item)) pieces.at(-1)!.push(item);
    else if (pieces.at(-1)!.length) pieces.push([]);
  }
  const longest = new Set(pieces.filter(({ length }) => length).sort((a, b) => b.length - a.length).slice(0, MOST));
  return pieces.filter((piece) => longest.has(piece)).map((piece) => before.find((known) => known.length === piece.length && known.every((item, i) => item === piece[i])) ?? piece);
}
