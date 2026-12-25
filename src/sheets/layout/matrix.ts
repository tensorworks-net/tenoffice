// The cells of an area as rows and columns that can be seen, numbered from 0 at the top left, with those around them,
// whose borders and text reach in: -1 is the one before the first.
import type { Rect } from '../../core/paint/scene.ts';
import type { CellRange } from '../grid.ts';
import type { CellError } from '../model.ts';
import { type Frame, frameOf, type Point, type Span, widened } from './frame.ts';
import type { SheetGeometry } from './geometry.ts';
import { isSlanted, type Look } from './look.ts';
import type { AreaView, CellView } from './view.ts';

export interface Raster {
  readonly pixel: number;
  readonly origin?: Point | undefined;
}

export class CellMatrix {
  readonly geometry: SheetGeometry;
  readonly frame: Frame;
  readonly view: AreaView;
  readonly rows: readonly Span[];
  readonly columns: readonly Span[];       // from left to right, whichever way the sheet runs
  readonly #rowIndexes: readonly number[]; // on the sheet, with those around. -1: there is none
  readonly #columnIndexes: readonly number[];
  readonly #cells: (CellView | undefined)[];
  readonly #merges: (CellRange | undefined)[];
  readonly #origins = new Map<CellRange, CellView>();
  readonly #errors: string | undefined;    // shown instead of errors

  // `viewOf` is asked for the cells of the area with those around it.
  constructor(geometry: SheetGeometry, area: CellRange, { pixel, origin }: Raster, viewOf: (area: CellRange) => AreaView, errors?: string) {
    const outside = widened(geometry, area), { rtl } = geometry;
    this.geometry = geometry;
    this.frame = frameOf(geometry, area, pixel, origin);
    this.view = viewOf(outside);
    this.#errors = errors;
    const { rows, columns } = this.frame, [before, after] = rtl ? [outside.right, outside.left] : [outside.left, outside.right];
    this.rows = rows;
    this.columns = columns;
    this.#rowIndexes = around(rows, outside.top, outside.bottom);
    this.#columnIndexes = around(columns, before, after);
    this.#cells = new Array(this.#rowIndexes.length * this.#columnIndexes.length);
    this.#merges = new Array(this.#cells.length);
    for (const merge of this.view.merges) {
      this.#rowIndexes.forEach((row, r) => {
        if (row < merge.top || row > merge.bottom) return;
        this.#columnIndexes.forEach((column, c) => {
          if (column >= merge.left && column <= merge.right) this.#merges[this.#place(r - 1, c - 1)] = merge;
        });
      });
    }
  }

  #place(r: number, c: number): number {
    return (r + 1) * this.#columnIndexes.length + c + 1;
  }

  // Any cell of the sheet.
  cell(row: number, column: number): CellView {
    const cell = this.view.at(row, column);
    return this.#errors !== undefined && isError(cell.value) ? { ...cell, value: this.#errors } : cell;
  }

  // Undefined where the sheet ends.
  at(r: number, c: number): CellView | undefined {
    const place = this.#place(r, c), row = this.#rowIndexes[r + 1]!, column = this.#columnIndexes[c + 1]!;
    return (this.#cells[place] ??= row < 0 || column < 0 ? undefined : this.cell(row, column));
  }

  mergeAt(r: number, c: number): CellRange | undefined {
    return this.#merges[this.#place(r, c)];
  }

  // The first of merged cells, which shows for all of them.
  origin(merge: CellRange): CellView {
    let origin = this.#origins.get(merge);
    if (!origin) this.#origins.set(merge, (origin = this.cell(merge.top, merge.left)));
    return origin;
  }

  // What a cell looks like, or the merged cells it is part of.
  look(r: number, c: number): Look | undefined {
    const merge = this.mergeAt(r, c);
    return (merge ? this.origin(merge) : this.at(r, c))?.look;
  }

  // Whether two cells beside each other are merged into one.
  together(r: number, c: number, otherRow: number, otherColumn: number): boolean {
    const merge = this.mergeAt(r, c);
    return merge !== undefined && merge === this.mergeAt(otherRow, otherColumn);
  }

  box(r: number, c: number): Rect {
    const row = this.rows[r]!, column = this.columns[c]!;
    return { x: column.start, y: row.start, width: column.size, height: row.size };
  }
}

const isError = (value: CellView['value']): value is CellError => typeof value === 'object';

const around = (spans: readonly Span[], before: number, after: number): number[] =>
  [before === spans[0]?.index ? -1 : before, ...spans.map(({ index }) => index), after === spans.at(-1)?.index ? -1 : after];

// How far text that is turned like this gets to the right while it climbs a row.
const leanOf = (rotation: Look['rotation'], height: number): number =>
  (typeof rotation !== 'number' || rotation === 0 || Math.abs(rotation) === 90 ? 0 : height / Math.tan((rotation * Math.PI) / 180));

// How far the top of a turned cell is to the right of its bottom.
export const slantOf = (look: Pick<Look, 'rotation' | 'borders'>, height: number): number => (isSlanted(look) ? leanOf(look.rotation, height) : 0);

const FARTHEST = 16;                       // columns from which slanted cells are looked for

// An area with the columns beside it whose slanted cells lean into it, or their turned text.
export function withLeaning({ rows, columns }: SheetGeometry, area: CellRange, rotationOf: (row: number, column: number) => Look['rotation']): CellRange {
  let { left, right } = area;
  const reach = (index: number, size: number, step: 1 | -1): number => {
    const from = step < 0 ? columns.start(area.left) : columns.end(area.right);
    let farthest = step < 0 ? area.left : area.right, column = columns.visible(farthest + step, step);
    for (let looked = 0; column !== undefined && looked < FARTHEST; looked++) {
      const away = step < 0 ? from - columns.end(column) : columns.start(column) - from;
      const slant = leanOf(rotationOf(index, column), size);
      if (Math.abs(slant) > away) farthest = column;
      column = columns.visible(column + step, step);
    }
    return farthest;
  };
  for (const { index, size } of rows.lines(area.top, area.bottom)) {
    left = Math.min(left, reach(index, size, -1));
    right = Math.max(right, reach(index, size, 1));
  }
  return { ...area, left, right };
}
