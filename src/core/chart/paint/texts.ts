// Where the texts of a chart are that somebody can write in: titles, and labels. For carets and selections in them.
import { equal } from '../../equal.ts';
import { IDENTITY, multiply, translation, type Item, type Matrix, type Scene } from '../../paint/scene.ts';
import type { BlockLayout } from '../../text/layout.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import { elementOf, type ChartElement } from './elements.ts';
import type { Label } from './text.ts';

export interface PartText {
  readonly said: string | RichText;        // a string if the part has no text of its own
  readonly font: CharacterProps;           // of letters that say nothing themselves
  readonly block?: BlockLayout;            // as it is laid out; there is none for plain letters
  readonly matrix: Matrix;                 // from the block to the chart
}
interface Noted extends Pick<PartText, 'said' | 'font' | 'block'> { readonly x: number; readonly y: number }
const notes = new WeakMap<Item, Noted>();

// The label as it is painted there, remembered with the first of its items.
export function painted(label: Label, x: number, y: number, said: string | RichText, font: CharacterProps): Scene {
  const items = label.paint(x, y);
  if (items[0]) notes.set(items[0], { said, font, x, y, ...(label.block && { block: label.block }) });
  return items;
}

// For an item that takes the place of another one.
export function sameText<T extends Item>(item: T, before: Item): T {
  const note = notes.get(before);
  if (note) notes.set(item, note);
  return item;
}

export function textIn(scene: Scene, element: ChartElement): PartText | undefined {
  const find = (items: Scene, matrix: Matrix, isInside: boolean): PartText | undefined => {
    for (const item of items) {
      const own = elementOf(item), isOwn = own ? equal(own, element) : isInside, note = isOwn ? notes.get(item) : undefined;
      if (note) return { said: note.said, font: note.font, ...(note.block && { block: note.block }), matrix: multiply(matrix, translation(note.x, note.y)) };
      const found = item.type === 'group' ? find(item.items, item.transform ? multiply(matrix, item.transform) : matrix, isOwn) : undefined;
      if (found) return found;
    }
    return undefined;
  };
  return find(scene, IDENTITY, false);
}
