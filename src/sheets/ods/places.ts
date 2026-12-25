// Where the cells of a sheet are, in points, as far as the file says it: to turn places of drawings into cells and back.
import { pointsOfWidth, USUAL_COLUMN } from '../widths.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { axisOf, type Axis } from '../layout/axis.ts';
import type { CellPoint, Sheet, SheetAnchor } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import { round } from '../../core/odf/values.ts';

export interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export const USUAL_HEIGHT = 12.8, USUAL_WIDTH = 64; // LibreOffice's, for sheets that do not say

const ROUNDING = 0.01;                      // what is this near to the next cell is in it

export class Places {
  readonly #columns: Axis;
  readonly #rows: Axis;

  constructor({ grid, defaults }: Pick<Sheet, 'grid' | 'defaults'>) {
    const height = defaults?.rowHeight ?? 15, width = pointsOfWidth(defaults?.columnWidth ?? USUAL_COLUMN);
    this.#rows = axisOf(MAX_ROWS, defaults?.zeroHeight ? 0 : height, grid.rowInfos.map(({ at, count, info }) => [at, count, info.hidden ? 0 : info.height ?? height] as const));
    this.#columns = axisOf(MAX_COLUMNS, width, grid.columnInfos.map(({ at, count, info }) => [at, count, info.hidden ? 0 : info.width === undefined ? width : pointsOfWidth(info.width)] as const));
  }

  left(column: number): number { return this.#columns.start(column); }
  top(row: number): number { return this.#rows.start(row); }

  point(x: number, y: number): CellPoint {
    const [across, down] = [Math.max(x, 0), Math.max(y, 0)], column = this.#columns.at(across + ROUNDING), row = this.#rows.at(down + ROUNDING);
    return { cell: cellName(row, column), dx: Math.max(round(across - this.left(column), 2), 0), dy: Math.max(round(down - this.top(row), 2), 0) };
  }

  // From the top left corner of the sheet
  #at({ cell, dx, dy }: CellPoint): readonly [x: number, y: number] {
    const { row = 0, column = 0 } = parseCell(cell) ?? {};
    return [this.left(column) + Math.min(dx, this.#columns.size(column)), this.top(row) + Math.min(dy, this.#rows.size(row))];
  }

  box(anchor: SheetAnchor): Box {
    if ('x' in anchor) return anchor;
    const [x, y] = this.#at(anchor.from);
    if (!('to' in anchor)) return { x, y, width: anchor.width, height: anchor.height };
    const [right, bottom] = this.#at(anchor.to);
    return { x, y, width: Math.max(right - x, 0), height: Math.max(bottom - y, 0) };
  }
}
