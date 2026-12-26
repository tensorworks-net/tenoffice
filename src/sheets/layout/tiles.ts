// The cells of a sheet in tiles of some rows by some columns, painted once and kept while one scrolls. A tile whose looks
// have not changed keeps its very scene, so a picture that was made of it can be found again by it.
import { type Item, type Rect, rectPath, type Scene, translation } from '../../core/paint/scene.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS, WHOLE_SHEET } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { intersection } from '../refs.ts';
import { paintCells, type PaintOptions } from './cells.ts';
import type { SheetEnvironment } from './environment.ts';
import { frameOf } from './frame.ts';
import type { SheetGeometry } from './geometry.ts';
import { HeadingTiles } from './heading-tiles.ts';
import { measureRows } from './heights.ts';
import { PIXEL } from './sizes.ts';

export interface Tile {
  readonly key: string;                    // stays while the tile is about the same cells
  readonly cells: CellRange;
  readonly rect: Rect;                     // on the sheet. What the scene draws outside of it is to be cut off
  readonly scene: Scene;                   // from the tile's own top left
  readonly item: Item;                     // the scene, cut off, at its place on the sheet: the same object for as long as nothing in it changes
}

interface Kept extends Tile {
  readonly sheet: Sheet;
  readonly edges: string;                  // of its rows and columns, which move and grow
  readonly environment: SheetEnvironment;
  readonly options: string;
  readonly pixel: number | undefined;
  readonly version: number;
  used: number;
}

const ROWS = 16, COLUMNS = 8, MOST = 400;  // rows and columns of a tile, and tiles that are kept

// They have fewer cells where these are large, so that a tile is a part of the window at every zoom, and not many times as large. Where
// these are small they do not have more: a tile is to be painted in the time that is left in a frame.
interface TileSize { readonly rows: number; readonly columns: number }
function sizeAt(pixel = PIXEL): TileSize {
  const by = 2 ** Math.min(0, Math.max(-2, Math.round(Math.log2(pixel / PIXEL))));
  return { rows: ROWS * by, columns: COLUMNS * by };
}

const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const; // where one scrolls to if nothing is known of it: mostly down

export class SheetTiles {
  readonly headings = new HeadingTiles();  // beside them
  readonly #kept = new Map<string, Kept>();
  #version = 0;
  #turn = 0;
  #from: Pick<CellRange, 'top' | 'left'> = { top: 0, left: 0 }; // what was in sight at the top left
  #way: readonly [down: number, across: number] = [0, 0]; // that one has scrolled from there

  // To be called when calculated values have changed. Edits of the workbook are noticed without.
  refresh(): void {
    this.#version++;
  }

  // The tiles that cover some cells.
  tiles(workbook: Workbook, index: number, area: CellRange, geometry: SheetGeometry, environment: SheetEnvironment, options: PaintOptions = {}): Tile[] {
    this.#turn++;
    const tiles = partsOf(area, geometry, sizeAt(options.pixel)).map((cells) => this.#tile(workbook, index, cells, geometry, environment, options));
    if (this.#kept.size > MOST) for (const [key, { used }] of this.#kept) if (used < this.#turn - 1) this.#kept.delete(key);
    return tiles;
  }

  // Paints one more tile around these cells, for when there is time left in a frame, so that it is there when one scrolls to
  // it: first where one is scrolling to, and there the nearest. Its cells, or undefined: all are there.
  ahead(workbook: Workbook, index: number, area: CellRange, geometry: SheetGeometry, environment: SheetEnvironment, options: PaintOptions = {}): CellRange | undefined {
    const sheet = workbook.sheets[index]!, height = area.bottom - area.top + 1, width = area.right - area.left + 1, { top, left } = this.#from;
    if (area.top !== top || area.left !== left) [this.#from, this.#way] = [area, [Math.sign(area.top - top), Math.sign(area.left - left)]];
    const along = ([down, across]: (typeof SIDES)[number]): number => down * this.#way[0] + across * this.#way[1];
    for (const [down, across] of SIDES.toSorted((a, b) => along(b) - along(a))) {
      const next = intersection(WHOLE_SHEET, {
        top: area.top + down * height, bottom: area.bottom + down * height, left: area.left + across * width, right: area.right + across * width,
      });
      if (!next) continue;
      const far = (cells: CellRange): number => (down ? Math.abs(cells.top - area.top) : Math.abs(cells.left - area.left));
      const missing = partsOf(next, geometry, sizeAt(options.pixel)).toSorted((a, b) => far(a) - far(b)).find((cells) => {
        const known = this.#kept.get(keyOf(sheet, cells));
        return known?.sheet !== sheet || known.version !== this.#version || known.environment !== environment || known.pixel !== options.pixel;
      });
      if (!missing) continue;
      measureRows(workbook, index, geometry, missing.top, missing.bottom, environment);
      this.#tile(workbook, index, missing, geometry, environment, options);
      return missing;
    }
    return undefined;
  }

  #tile(workbook: Workbook, index: number, cells: CellRange, geometry: SheetGeometry, environment: SheetEnvironment, options: PaintOptions): Tile {
    const sheet = workbook.sheets[index]!, key = keyOf(sheet, cells);
    const frame = frameOf(geometry, cells, options.pixel ?? PIXEL), rect = frame.rect(cells);
    const { editing } = options, isEdited = editing && editing.row <= cells.bottom && editing.row >= cells.top; // its text may reach over other tiles
    const own = JSON.stringify({ ...options, editing: isEdited ? editing : undefined });
    const edges = [...frame.rows.map(({ start }) => start - rect.y), rect.height, ...frame.columns.map(({ start }) => start - rect.x), rect.width]
      .map((edge) => edge.toFixed(3)).join();
    const known = this.#kept.get(key), looksSame = known?.edges === edges && known.options === own && known.environment === environment;
    if (looksSame && known.sheet === sheet && known.version === this.#version) {
      known.used = this.#turn;
      return sameRect(known.rect, rect) ? known : this.#keep({ ...known, rect, item: placed(known.scene, rect) });
    }
    const painted = paintCells(workbook, index, cells, environment, { ...options, origin: { x: rect.x, y: rect.y } }, geometry);
    const isAsBefore = known !== undefined && sameScene(known.scene, painted), scene = isAsBefore ? known.scene : painted;
    const item = isAsBefore && sameRect(known.rect, rect) ? known.item : placed(scene, rect);
    return this.#keep({ key, cells, rect, scene, item, sheet, edges, environment, options: own, pixel: options.pixel, version: this.#version, used: this.#turn });
  }

  #keep(tile: Kept): Kept {
    this.#kept.set(tile.key, tile);
    return tile;
  }
}

const keyOf = ({ id }: Sheet, { top, left, bottom, right }: CellRange): string => `${id}!${top},${left},${bottom},${right}`;
const placed = (items: Scene, { x, y, width, height }: Rect): Item =>
  ({ type: 'group', transform: translation(x, y), clip: rectPath({ x: 0, y: 0, width, height }), items, isLasting: true });

// The cells of each tile that has some of an area, if any of its own can be seen.
function partsOf({ top, left, bottom, right }: CellRange, { rows, columns }: SheetGeometry, size: TileSize): CellRange[] {
  const parts: CellRange[] = [];
  for (let r = Math.floor(top / size.rows); r <= Math.floor(bottom / size.rows); r++) {
    const first = r * size.rows, last = Math.min(MAX_ROWS, first + size.rows) - 1;
    if (rows.start(last + 1) === rows.start(first)) continue;
    for (let c = Math.floor(left / size.columns); c <= Math.floor(right / size.columns); c++) {
      const from = c * size.columns, to = Math.min(MAX_COLUMNS, from + size.columns) - 1;
      if (columns.start(to + 1) > columns.start(from)) parts.push({ top: first, left: from, bottom: last, right: to });
    }
  }
  return parts;
}

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

// Scenes are plain data, most of it shared.
export function sameScene(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => sameScene(value, b[i]));
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => sameScene(a[key as keyof typeof a], b[key as keyof typeof b]));
}

