// The row numbers and column letters while one scrolls, in groups of some rows or columns. Like the tiles of the cells (tiles.ts)
// each is the same object for as long as it looks the same, so that a canvas can keep a picture of it.
import type { Fonts } from '../../core/fonts/fonts.ts';
import { type Item, rectPath, type Scene } from '../../core/paint/scene.ts';
import type { Workbook } from '../model.ts';
import type { SheetEnvironment } from './environment.ts';
import { frameOf } from './frame.ts';
import type { SheetGeometry } from './geometry.ts';
import { type HeadingOptions, paintColumnHeadings, paintRowHeadings } from './headings.ts';
import { normalFont, PIXEL } from './sizes.ts';

const TOGETHER = { rows: 16, columns: 8 }, MOST = 100; // groups that are kept
type Kind = keyof typeof TOGETHER;

export class HeadingTiles {
  readonly #kept = new Map<string, { readonly looks: string; readonly fonts: Fonts; readonly item: Item }>();

  // As paintRowHeadings and paintColumnHeadings do, of which the size has to be known.
  paint(kind: Kind, workbook: Workbook, geometry: SheetGeometry, first: number, last: number, environment: SheetEnvironment, options: HeadingOptions & { readonly size: number }): Scene {
    const by = TOGETHER[kind], end = geometry[kind].count - 1, items: Item[] = [];
    if (this.#kept.size > MOST) this.#kept.clear();
    for (let from = first - (first % by); from <= last; from += by) items.push(...this.#group(kind, workbook, geometry, from, Math.min(end, from + by - 1), environment, options));
    return items;
  }

  #group(kind: Kind, workbook: Workbook, geometry: SheetGeometry, from: number, to: number, environment: SheetEnvironment, options: HeadingOptions & { readonly size: number }): Scene {
    const { pixel = PIXEL, size, states, colors } = options, { fonts } = environment, isRow = kind === 'rows';
    const spans = frameOf(geometry, isRow ? { top: from, bottom: to, left: 0, right: 0 } : { top: 0, bottom: 0, left: from, right: to }, pixel)[kind];
    if (!spans.length) return [];
    const looks = JSON.stringify([normalFont(workbook), geometry.rtl, pixel, size, colors, spans.map(({ index, start, size }) => [index, start, size, states?.(index)])]);
    const key = `${kind}${from}`, known = this.#kept.get(key);
    if (known?.looks === looks && known.fonts === fonts) return [known.item];
    const { start } = spans[0]!, { start: last, size: length } = spans.at(-1)!, long = last + length - start;
    const items = (isRow ? paintRowHeadings : paintColumnHeadings)(workbook, geometry, from, to, environment, options);
    const item: Item = { type: 'group', clip: rectPath(isRow ? { x: 0, y: start, width: size, height: long } : { x: start, y: 0, width: long, height: size }), items, isLasting: true };
    this.#kept.set(key, { looks, fonts, item });
    return [item];
  }
}
