// One picture after another of nearly the same scene, as while somebody drags one shape of a thousand or writes in it. If that takes
// long, what stays as it was is drawn once on canvases of its own, what is below the change and what is above it, and from then on
// they are put down whole. It looks the same as if all had been drawn anew.
import { sceneBounds } from '../bounds.ts';
import type { Item, Scene } from '../scene.ts';
import { composite, layerOf } from './layer.ts';
import type { Painter } from './painter.ts';
import { mayStand } from './sprites.ts';

export interface Shown {
  readonly scene: Scene;
  readonly still: readonly Scene[];        // pieces of it that have a canvas, in their order
  readonly took: number;                   // milliseconds
}

const SLOW = 5;                            // milliseconds: a third of a frame
const MOST = 3;                            // so many canvases as large as the page: below, between and above

export function paintAfter(painter: Painter, scene: Scene, before: Shown | undefined, paint: (painter: Painter, scene: Scene) => void, slow = SLOW): Shown {
  const begin = performance.now();
  let still = before?.still ?? [], parts = partsOf(scene, still);
  if (before && before.took > slow) {
    const there = new Set(before.scene), stays = (item: Item): boolean => there.has(item) && mayStand(item, painter.images);
    const drawn = parts.flatMap(({ items, isStill }) => (isStill ? [] : items));
    if (drawn.filter(stays).length * 2 > drawn.length) parts = partsOf(scene, still = stillIn(scene, stays, still));
  }
  for (const { items, isStill } of parts) {
    const layer = isStill ? layerOf(painter, { of: items, as: 'still', shown: items, area: sceneBounds(items) }, (inner) => { paint(inner, items); }) : undefined;
    if (layer) composite(painter.context, layer);
    else if (!isStill) paint(painter, items);
  }
  return { scene, still, took: performance.now() - begin };
}

function partsOf(scene: Scene, still: readonly Scene[]): { readonly items: Scene; readonly isStill: boolean }[] {
  const parts: { items: Scene; isStill: boolean }[] = [], drawn = (from: number, to: number): void => { if (from < to) parts.push({ items: scene.slice(from, to), isStill: false }); };
  let at = 0;
  for (const items of still) {
    const from = scene.indexOf(items[0]!, at);
    if (from < 0 || items.some((item, i) => scene[from + i] !== item)) continue;
    drawn(at, from);
    parts.push({ items, isStill: true });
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
