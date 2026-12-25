// The cells of a sheet in tiles of some rows by some columns, painted once and kept while one scrolls. A tile whose looks
// have not changed keeps its very scene, so a picture that was made of it can be found again by it.
import type { Rect, Scene } from '../../core/paint/scene.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { paintCells, type PaintOptions } from './cells.ts';
import type { SheetEnvironment } from './environment.ts';
import { frameOf } from './frame.ts';
import type { SheetGeometry } from './geometry.ts';
import { PIXEL } from './sizes.ts';

export interface Tile {
  readonly key: string;                    // stays while the tile is about the same cells
  readonly cells: CellRange;
  readonly rect: Rect;                     // on the sheet. What the scene draws outside of it is to be cut off
  readonly scene: Scene;                   // from the tile's own top left
}

interface Kept extends Tile {
  readonly sheet: Sheet;
  readonly edges: string;                  // of its rows and columns, which move and grow
  readonly environment: SheetEnvironment;
  readonly options: string;
  readonly version: number;
  used: number;
}

const ROWS = 32, COLUMNS = 8, MOST = 400;  // rows and columns of a tile, and tiles that are kept

export class SheetTiles {
  readonly #kept = new Map<string, Kept>();
  #version = 0;
  #turn = 0;

  // To be called when calculated values have changed. Edits of the workbook are noticed without.
  refresh(): void {
    this.#version++;
  }

  // The tiles that cover some cells.
  tiles(
    workbook: Workbook, index: number, { top, left, bottom, right }: CellRange, geometry: SheetGeometry, environment: SheetEnvironment, options: PaintOptions = {},
  ): Tile[] {
    const tiles: Tile[] = [], { rows, columns } = geometry;
    this.#turn++;
    for (let r = Math.floor(top / ROWS); r <= Math.floor(bottom / ROWS); r++) {
      const first = r * ROWS, last = Math.min(MAX_ROWS, first + ROWS) - 1;
      if (rows.start(last + 1) === rows.start(first)) continue; // all of it hidden
      for (let c = Math.floor(left / COLUMNS); c <= Math.floor(right / COLUMNS); c++) {
        const from = c * COLUMNS, to = Math.min(MAX_COLUMNS, from + COLUMNS) - 1;
        if (columns.start(to + 1) > columns.start(from)) tiles.push(this.#tile(workbook, index, { top: first, left: from, bottom: last, right: to }, geometry, environment, options));
      }
    }
    if (this.#kept.size > MOST) for (const [key, { used }] of this.#kept) if (used < this.#turn - 1) this.#kept.delete(key);
    return tiles;
  }

  #tile(workbook: Workbook, index: number, cells: CellRange, geometry: SheetGeometry, environment: SheetEnvironment, options: PaintOptions): Tile {
    const sheet = workbook.sheets[index]!, key = `${sheet.id}!${cells.top},${cells.left}`;
    const frame = frameOf(geometry, cells, options.pixel ?? PIXEL), rect = frame.rect(cells);
    const { editing } = options, isEdited = editing && editing.row <= cells.bottom && editing.row >= cells.top; // its text may reach over other tiles
    const own = JSON.stringify({ ...options, editing: isEdited ? editing : undefined });
    const edges = [...frame.rows.map(({ start }) => start - rect.y), rect.height, ...frame.columns.map(({ start }) => start - rect.x), rect.width]
      .map((edge) => edge.toFixed(3)).join();
    const known = this.#kept.get(key), looksSame = known?.edges === edges && known.options === own && known.environment === environment;
    if (looksSame && known.sheet === sheet && known.version === this.#version) {
      known.used = this.#turn;
      return sameRect(known.rect, rect) ? known : this.#keep({ ...known, rect });
    }
    const painted = paintCells(workbook, index, cells, environment, { ...options, origin: { x: rect.x, y: rect.y } }, geometry);
    const scene = known && sameScene(known.scene, painted) ? known.scene : painted;
    return this.#keep({ key, cells, rect, scene, sheet, edges, environment, options: own, version: this.#version, used: this.#turn });
  }

  #keep(tile: Kept): Kept {
    this.#kept.set(tile.key, tile);
    return tile;
  }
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

