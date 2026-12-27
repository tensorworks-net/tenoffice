// The text of cells in its place. What does not fit goes on over empty neighbors, and is cut where they end; so text may
// also come from beside the area that is painted.
import { type Item, type Rect, rectPath, type Scene } from '../../core/paint/scene.ts';
import type { CellRange, Grid } from '../grid.ts';
import type { CellMatrix } from './matrix.ts';
import { type PlacedText, placeText } from './place.ts';
import { OUTER_LINE, PIXEL, PRINTED_AT } from './sizes.ts';
import type { CellView } from './view.ts';

const FARTHEST = 64;                       // cells to look at for text that comes from beside the area
const NEARBY = 20;                         // where one looks at every column: values may have spilled there, which are not in the file
const TOLERANCE = 1.5 * PIXEL;             // text may be so much larger than its cell and is not cut off

export class CellTexts {
  readonly scene: Item[] = [];
  readonly #cells: CellMatrix;
  readonly #grid: Grid;
  readonly #down: number;
  readonly #crossed = new Set<number>();   // edges between columns that have text over them

  constructor(cells: CellMatrix, grid: Grid, printer = 1) {
    this.#cells = cells;
    this.#grid = grid;
    // Excel scales horizontal text from the inside of the grid line, eight printer dots from
    // the margin. The inset from the grid's origin is in the line at 100% and stays fixed.
    this.#down = (OUTER_LINE - PRINTED_AT.y) * (1 / printer - 1);
  }

  // Whether text goes over the edge on the left of a cell.
  crosses(r: number, c: number): boolean {
    return this.#crossed.has(this.#edge(r, c));
  }
  #edge(r: number, c: number): number {
    return r * (this.#cells.columns.length + 1) + c;
  }

  // ---- neighbors, by their columns on the sheet ----

  #step(right: boolean): 1 | -1 {
    return right === this.#cells.geometry.rtl ? -1 : 1;
  }
  #beside(column: number, right: boolean): number | undefined {
    const step = this.#step(right);
    return this.#cells.geometry.columns.visible(column + step, step);
  }
  #isFree(row: number, column: number): boolean {
    const { view } = this.#cells;
    return view.isEmpty(row, column) && !view.isMerged(row, column);
  }
  #box(row: number, column: number): Rect {
    return this.#cells.frame.rect({ top: row, left: column, bottom: row, right: column });
  }

  // Widens `box` over the free cells on one side, one after the other while `goes` says so.
  #extend(r: number, row: number, column: number, box: Rect, right: boolean, goes: (box: Rect, next: number) => boolean): Rect {
    let result = box;
    for (let next = this.#beside(column, right); next !== undefined && this.#isFree(row, next) && goes(result, next); next = this.#beside(next, right)) {
      const more = this.#box(row, next);
      if (right) this.#cross(r, more.x);
      else this.#cross(r, more.x + more.width);
      result = { ...result, x: Math.min(result.x, more.x), width: result.width + more.width };
    }
    return result;
  }
  #cross(r: number, x: number): void {
    const { columns } = this.#cells, last = columns.at(-1)!;
    const c = x === last.start + last.size ? columns.length : columns.findIndex(({ start }) => start === x);
    if (c >= 0) this.#crossed.add(this.#edge(r, c));
  }

  // ---- drawing ----

  // The box of a cell that is in the middle over those after it.
  boxAcross(r: number, { row, column, look }: CellView, box: Rect): Rect {
    if (look.horizontal !== 'centerContinuous') return box;
    return this.#extend(r, row, column, box, !this.#cells.geometry.rtl, (_, next) => this.#cells.cell(row, next).look.horizontal === 'centerContinuous');
  }

  draw(r: number, cell: CellView, box: Rect, merge?: CellRange): void {
    if (this.#down && cell.look.rotation === 0) box = { ...box, y: box.y + this.#down };
    const { row, column, look } = cell, { looks, options } = this.#cells.view, placed = placeText(cell, box, looks, options);
    if (!placed) return;
    const isSlanted = typeof look.rotation === 'number' && look.rotation !== 0 && Math.abs(look.rotation) !== 90;
    let room = box;
    if (isSlanted) room = { ...box, x: placed.x, width: placed.width };
    else if (placed.overflows && !merge) {
      room = this.#extend(r, row, column, room, false, ({ x }) => x > placed.x + 0.01);
      room = this.#extend(r, row, column, room, true, ({ x, width }) => x + width < placed.x + placed.width - 0.01);
    }
    const { columns } = this.#cells, first = columns[0]!, last = columns.at(-1)!;
    if (room.x + room.width <= first.start || room.x >= last.start + last.size) return;
    this.scene.push(...cut(placed, room));
  }

  // Text from the nearest cell beside the area that has something, if there is nothing in between.
  drawFromBeside(r: number, right: boolean): void {
    const { rows, columns, view, geometry } = this.#cells, { index: row } = rows[r]!, step = this.#step(right);
    const edge = right ? columns.at(-1)! : columns[0]!;
    if (!this.#isFree(row, edge.index)) return;
    let column = this.#beside(edge.index, right);
    for (let looked = 0; column !== undefined && looked < FARTHEST; looked++) {
      if (view.isMerged(row, column)) return;
      if (!view.isEmpty(row, column)) {
        const cell = this.#cells.cell(row, column);
        if (typeof cell.value === 'string' && !cell.conditions?.hidesValue) this.draw(r, cell, this.boxAcross(r, cell, this.#box(row, column)));
        return;
      }
      const next: number | undefined = looked < NEARBY ? column + step : this.#grid.nearest(row, column, step);
      column = next === undefined || next < 0 ? undefined : geometry.columns.visible(next, step);
    }
  }
}

function cut({ x, y, width, height, scene }: PlacedText, room: Rect): Scene {
  const fits = x >= room.x - 0.01 && x + width <= room.x + room.width + 0.01 && y >= room.y - TOLERANCE && y + height <= room.y + room.height + TOLERANCE;
  return fits ? scene : [{ type: 'group', items: scene, clip: rectPath(room) }];
}
