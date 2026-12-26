// Where the texts of a chart are that somebody can write in: titles, and labels. For carets and selections in them.
import { get, type Path } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import { IDENTITY, multiply, translation, type Item, type Matrix, type Scene } from '../../paint/scene.ts';
import type { BlockLayout } from '../../text/layout.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import type { Chart } from '../model.ts';
import { elementOf, type ChartElement } from './elements.ts';
import type { Label } from './text.ts';

export interface PartText {
  readonly said: string | RichText;        // a string if the part has no text of its own
  readonly font: CharacterProps;           // of letters that say nothing themselves
  readonly block?: BlockLayout;            // as it is laid out; there is none for plain letters
  readonly matrix: Matrix;                 // from the block to the chart
}
interface Noted extends Pick<PartText, 'said' | 'font' | 'block'> { readonly x: number; readonly y: number }
const notes = new WeakMap<Item, Noted>(), fonts = new WeakMap<RichText, CharacterProps>();

// The label as it is painted there, remembered with the first of its items.
export function painted(label: Label, x: number, y: number, said: string | RichText, font: CharacterProps): Scene {
  const items = label.paint(x, y);
  if (items[0]) notes.set(items[0], { said, font, x, y, ...(label.block && { block: label.block }) });
  if (typeof said !== 'string') fonts.set(said, font);
  return items;
}

// What the letters of such a text looked like where it was painted last, if they say nothing themselves: for commands that know of no
// layout. Undefined: nobody has seen it yet.
export const fontOfText = (text: RichText): CharacterProps | undefined => fonts.get(text);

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

// Which part has its text at a path in the chart, as ['axes', 1, 'title', 'text']: `pathOf` of chart/edit the other way round.
export function partOfText(chart: Chart, path: Path): ChartElement | undefined {
  const [list, at, what, , point] = path, axis = list === 'axes' ? chart.axes[at as number]?.id : undefined, series = at as number;
  if (path.at(-1) !== 'text') return undefined;
  if (list === 'title') return { element: 'title' };
  if (axis !== undefined) return what === 'title' ? { element: 'axisTitle', axis } : what === 'displayUnits' ? { element: 'axisUnits', axis } : undefined;
  if (list !== 'series') return undefined;
  if (what === 'labels') return { element: 'label', series, point: Number(point) };
  return what === 'trendlines' ? { element: 'trendlineLabel', series, index: path[3] as number } : undefined;
}

export type ChartText = (chart: Chart, path: Path, scene: Scene) => PartText & { readonly text: RichText } | undefined;

// The same for the text at such a path.
export const chartText: ChartText = (chart, path, scene) => {
  const element = partOfText(chart, path), found = element && textIn(scene, element), text = get(chart, path) as RichText | undefined;
  return found && text && { ...found, text };
};
