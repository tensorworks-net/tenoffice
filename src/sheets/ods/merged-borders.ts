// ODF says the lines around merged cells at the first of them, and what the covered ones say does not count. In the model, as
// in Excel, the cells along each edge have the lines of that edge.
import { formatOf, internFormat, resolveFormat } from '../format.ts';
import type { CellRange, Grid } from '../grid.ts';
import type { Cell, CellBorder, CellBorders, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';

type Styles = Pick<Workbook, 'styles'>;
type Lines = { -readonly [Side in 'left' | 'right' | 'top' | 'bottom']?: CellBorder | undefined };

const MOST_ALONG = 10_000;                 // cells of an edge
const NONE: CellBorder = { style: 'none' };

const isSame = (one: CellBorder = NONE, other: CellBorder = NONE): boolean =>
  one.style === other.style && one.solid === other.solid && JSON.stringify(one.color) === JSON.stringify(other.color);

// Changes of lines, compared with those that cells have already, be it from their styles.
class Edit {
  readonly #grid: Grid;
  readonly #styles: Styles;
  readonly #cells: (readonly [number, number, Cell])[] = [];

  constructor(grid: Grid, styles: Styles) {
    this.#grid = grid;
    this.#styles = styles;
  }

  linesOf(row: number, column: number): CellBorders {
    return resolveFormat(this.#styles, formatOf({ grid: this.#grid }, row, column)).borders ?? {};
  }
  // An undefined line takes away the one that is there.
  set(row: number, column: number, lines: Lines): void {
    const known = this.linesOf(row, column), sides = Object.keys(lines) as (keyof Lines)[];
    const changed = sides.filter((side) => !isSame(lines[side], known[side])).map((side) => [side, lines[side] ?? NONE] as const);
    if (!changed.length) return;
    const own = formatOf({ grid: this.#grid }, row, column), borders = { ...own?.borders, ...Object.fromEntries(changed) };
    this.#cells.push([row, column, { ...this.#grid.cell(row, column), format: internFormat({ ...own, borders }) }]);
  }
  result(): Grid {
    return this.#cells.length ? this.#grid.edited({ cells: this.#cells }) : this.#grid;
  }
}

// From ODF: the lines of the first cell go to the edges.
export function spreadBorders(grid: Grid, merges: readonly string[], styles: Styles): Grid {
  const edit = new Edit(grid, styles);
  for (const range of merges.map(parseRange)) {
    if (!range) continue;
    const { top, left, bottom, right } = range, around = edit.linesOf(top, left);
    const add = (row: number, column: number): void => {
      if (row === top && column === left) return;
      edit.set(row, column, {
        ...(column === left && { left: around.left }), ...(column === right && { right: around.right }),
        ...(row === top && { top: around.top }), ...(row === bottom && { bottom: around.bottom }),
      });
    };
    for (let row = top; row <= Math.min(bottom, top + MOST_ALONG); row++) {
      add(row, left);
      if (right > left) add(row, right);
    }
    for (let column = left + 1; column < right; column++) {
      add(top, column);
      if (bottom > top) add(bottom, column);
    }
  }
  return edit.result();
}

// To ODF: the first cell gets the lines of the edges that are not its own.
export function gatherBorders(grid: Grid, merges: readonly CellRange[], styles: Styles): Grid {
  const edit = new Edit(grid, styles);
  for (const { top, left, bottom, right } of merges) {
    edit.set(top, left, { ...(right > left && { right: edit.linesOf(top, right).right }), ...(bottom > top && { bottom: edit.linesOf(bottom, left).bottom }) });
  }
  return edit.result();
}
