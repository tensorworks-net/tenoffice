// Where rows and columns are, in points: places in drawings are parts of cells.
import type { CellFont, CellPoint, Sheet } from '../../model.ts';
import type { Grid } from '../../grid.ts';
import { pixels } from '../../../core/units.ts';
import { cellName, parseCell } from '../../refs.ts';
import type { Reader, Writer } from '../../../core/ole/biff/bytes.ts';

const ACROSS = 1024, DOWN = 256;           // the parts of a column and of a row
const LAST_ROW = 0xffff, LAST_COLUMN = 0xff, HOME = { row: 0, column: 0 };

// How wide a digit is, for the size of the letters.
const DIGITS: readonly (readonly [font: RegExp, width: number])[] = [
  [/calibri/i, 0.507], [/times|roman|garamond|cambria/i, 0.5], [/courier|mono/i, 0.6], [/verdana/i, 0.636], [/tahoma/i, 0.546],
];
const digitPixels = ({ font, size = 10 }: CellFont = {}): number =>
  Math.max(1, Math.round((size / 0.75) * (DIGITS.find(([name]) => name.test(font?.latin ?? ''))?.[1] ?? 0.556)));

// How high a row is that says nothing, in points.
export const usualHeight = ({ size = 10 }: CellFont = {}): number =>
  (size === 10 ? 12.75 : size === 11 ? 15 : Math.round(size * 1.3 * 4) / 4);

export interface SheetAxes {
  // Reads a column, how far into it, a row, how far into it.
  point(reader: Reader): { readonly point: CellPoint; readonly x: number; readonly y: number };
  // The other way.
  write(out: Writer, point: CellPoint): void;
  find(x: number, y: number): CellPoint;
  place(point: CellPoint): { readonly x: number; readonly y: number };
}

export function sheetAxes(grid: Grid, defaults: Sheet['defaults'] = {}, normal?: CellFont): SheetAxes {
  const digit = digitPixels(normal);
  const widthOf = (width: number): number => pixels(Math.trunc(((256 * width + Math.trunc(128 / digit)) / 256) * digit));
  const usualWidth = defaults.columnWidth !== undefined ? widthOf(defaults.columnWidth)
    : pixels(Math.ceil(((defaults.baseColumnWidth ?? 8) * digit + 5) / 8) * 8);
  const usual = defaults.zeroHeight ? 0 : defaults.rowHeight ?? usualHeight(normal);
  const columns = [...grid.columns()].map(([at, count, { width, hidden }]) =>
    [at, count, hidden ? 0 : width === undefined ? usualWidth : widthOf(width)] as const);
  const rows = [...grid.rows()].map(([at, count, { height, hidden }]) =>
    [at, count, hidden ? 0 : height ?? usual] as const);
  const horizontal = new Axis(columns, usualWidth), vertical = new Axis(rows, usual);
  return {
    point(reader) {
      const column = reader.u16(), dx = reader.i16(), row = reader.u16(), dy = reader.i16();
      const [left, width] = horizontal.place(column), [top, height] = vertical.place(row);
      const x = (width * Math.min(dx, ACROSS)) / ACROSS, y = (height * Math.min(dy, DOWN)) / DOWN;
      return { point: { cell: cellName(row, column), dx: round(x), dy: round(y) }, x: left + x, y: top + y };
    },
    write(out, { cell, dx, dy }) {
      const { row, column } = parseCell(cell) ?? HOME, width = horizontal.place(column)[1], height = vertical.place(row)[1];
      out.u16(Math.min(column, LAST_COLUMN)).u16(parts(dx, width, ACROSS)).u16(Math.min(row, LAST_ROW)).u16(parts(dy, height,
        DOWN));
    },
    find(x, y) {
      const [column, dx] = horizontal.find(x), [row, dy] = vertical.find(y);
      return { cell: cellName(row, column), dx, dy };
    },
    place({ cell, dx, dy }) {
      const { row, column } = parseCell(cell) ?? HOME;
      return { x: horizontal.place(column)[0] + dx, y: vertical.place(row)[0] + dy };
    },
  };
}
const parts = (inside: number, size: number, most: number): number =>
  (size > 0 ? Math.max(0, Math.min(most, Math.round((inside / size) * most))) : 0);
const round = (value: number): number => Math.round(value * 100) / 100;

type Stretch = readonly [at: number, count: number, size: number];

// Looks up sums of sizes, of which only the ones that are not usual are listed.
class Axis {
  readonly #stretches: readonly Stretch[];
  readonly #extra: number[] = [];          // how much more than usual everything before a stretch is
  readonly #usual: number;

  constructor(stretches: readonly Stretch[], usual: number) {
    this.#stretches = stretches;
    this.#usual = usual;
    let extra = 0;
    for (const [, count, size] of stretches) {
      this.#extra.push(extra);
      extra += count * (size - usual);
    }
    this.#extra.push(extra);
  }

  // Where one begins, and how long it is.
  place(index: number): readonly [start: number, size: number] {
    let low = 0, high = this.#stretches.length;                // the last stretch that begins at it or before
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#stretches[middle]![0] <= index) low = middle + 1;
      else high = middle;
    }
    const found = this.#stretches[low - 1], usual = index * this.#usual;
    if (!found) return [usual, this.#usual];
    const [at, count, size] = found, inside = index < at + count;
    return [
      usual + (inside ? this.#extra[low - 1]! + (index - at) * (size - this.#usual) : this.#extra[low]!),
      inside ? size : this.#usual,
    ];
  }

  // What is at a place, and how far into it that is.
  find(position: number): readonly [index: number, inside: number] {
    const start = (i: number): number => this.#stretches[i]![0] * this.#usual + this.#extra[i]!;
    let low = 0, high = this.#stretches.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (start(middle) <= position) low = middle + 1;
      else high = middle;
    }
    let first = 0, rest = Math.max(0, position);
    if (low > 0) {
      const [at, count, size] = this.#stretches[low - 1]!, inside = position - start(low - 1);
      if (inside < count * size) return split(at, inside, size);
      first = at + count;
      rest = inside - count * size;
    }
    return split(first, rest, this.#usual);
  }
}

function split(first: number, rest: number, size: number): readonly [index: number, inside: number] {
  const count = size > 0 ? Math.floor(rest / size) : 0;
  return [first + count, rest - count * size];
}
