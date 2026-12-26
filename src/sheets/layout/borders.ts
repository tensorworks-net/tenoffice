// Borders and the lines of the grid. Neighbors share an edge and each may have an opinion on it: the heavier one is drawn.
// Edges that go on from cell to cell become one line, so that dashes run through.
import { append } from '../../core/lists.ts';
import type { Item, PathCommand, Scene } from '../../core/paint/scene.ts';
import type { CellBorder } from '../model.ts';
import type { Point, Span } from './frame.ts';
import type { BorderPaint } from './look.ts';
import { PIXEL } from './sizes.ts';

type Style = BorderPaint['style'];

// How heavy each style is, how many of Excel's pixels wide, and its dashes in these.
const STYLES: Readonly<Record<Style, { readonly rank: number; readonly width: number; readonly dash?: readonly number[] }>> = {
  none: { rank: 0, width: 0 },
  hairline: { rank: 1, width: 2 / 3 },
  hair: { rank: 1, width: 1, dash: [1, 1] },
  dotted: { rank: 2, width: 1, dash: [2, 2] },
  dashDotDot: { rank: 3, width: 1, dash: [9, 3, 3, 3, 3, 3] },
  dashDot: { rank: 4, width: 1, dash: [9, 3, 3, 3] },
  dashed: { rank: 5, width: 1, dash: [3, 1] },
  thin: { rank: 6, width: 1 },
  mediumDashDotDot: { rank: 7, width: 2, dash: [9, 3, 3, 3, 3, 3] },
  slantDashDot: { rank: 8, width: 2, dash: [11, 1, 5, 1] },
  mediumDashDot: { rank: 9, width: 2, dash: [9, 3, 3, 3] },
  mediumDashed: { rank: 10, width: 2, dash: [9, 3] },
  medium: { rank: 11, width: 2 },
  double: { rank: 12, width: 3 },
  thick: { rank: 13, width: 3 },
};

// How thick a line of so many of Excel's pixels is: on a screen whole ones of its own, whatever the zoom, and at least one.
const thickness = (width: number, pixel: number): number => (pixel ? Math.max(1, Math.ceil((width * PIXEL) / pixel - 0.501)) * pixel : width * PIXEL);
const thicknessOf = ({ style }: BorderPaint, pixel: number): number => (style === 'double' ? 3 * thickness(1, pixel) : thickness(STYLES[style].width, pixel));

export const heavier = (first: BorderPaint | undefined, second: BorderPaint | undefined): BorderPaint | undefined =>
  (!first || !second ? first ?? second : STYLES[second.style].rank > STYLES[first.style].rank ? second : first);

// Gathers lines, for all of one kind to be painted together.
export class Lines {
  readonly pixel: number;                  // of the screen, in points. 0: on paper
  readonly #paths = new Map<BorderPaint['paint'], Map<Style, PathCommand[]>>();

  constructor(pixel = 0) {
    this.pixel = pixel;
  }

  add({ style, paint }: BorderPaint, ...path: readonly PathCommand[]): void {
    let styles = this.#paths.get(paint);
    if (!styles) this.#paths.set(paint, (styles = new Map()));
    const known = styles.get(style);
    if (known) append(known, path);
    else styles.set(style, [...path]);
  }

  scene(): Scene {
    const items: (Item & { readonly rank: number })[] = [];
    for (const [paint, styles] of this.#paths) {
      for (const [style, path] of styles) {
        const { rank, width, dash } = STYLES[style];
        const unit = thickness(1, this.pixel);
        const stroke = { paint, width: style === 'double' ? unit : thickness(width, this.pixel), ...(dash && { dash: dash.map((length) => length * unit) }) };
        items.push({ type: 'path', path, stroke, rank });
      }
    }
    return items.sort((a, b) => a.rank - b.rank).map(({ rank: _, ...item }) => item);
  }
}

// What there is on each edge between the cells of a frame. `vertical(r, c)` is on the left of cell c, `horizontal(r, c)`
// above cell r, both one more than there are cells.
export interface Edges {
  vertical(row: number, column: number): BorderPaint | undefined;
  horizontal(row: number, column: number): BorderPaint | undefined;
}

// The edges of a list of spans: where each begins, and where the last one ends.
export const edgesOf = (spans: readonly Span[]): number[] => {
  const last = spans.at(-1);
  return last ? [...spans.map(({ start }) => start), last.start + last.size] : [];
};

// A thin line lies on the last pixel of the cell before the edge, as the line of the grid does; wider ones around that.
const centerOf = (edge: number, border: BorderPaint, pixel: number, begin: number): number => {
  if (!pixel) return edge;
  const width = thicknessOf(border, pixel);
  return edge === begin ? edge + width / 2 : edge - (Math.round(width / pixel) % 2 ? 0.5 : 1) * pixel;
};

// `begins` is where the sheet does: no pixel is before that.
export function paintBorders(lines: Lines, edges: Edges, xs: readonly number[], ys: readonly number[], begins: Point = { x: 0, y: 0 }): void {
  const { pixel } = lines, rows = ys.length - 1, columns = xs.length - 1, unit = thickness(1, pixel);
  const { vertical, horizontal } = edges;
  // Which lines meet at a corner: lines end where the outer side of those across them is.
  const up = (r: number, c: number) => (r > 0 ? vertical(r - 1, c) : undefined);
  const down = (r: number, c: number) => (r < rows ? vertical(r, c) : undefined);
  type Border = BorderPaint | undefined;
  const before = (r: number, c: number) => (c > 0 ? horizontal(r, c - 1) : undefined);
  const after = (r: number, c: number) => (c < columns ? horizontal(r, c) : undefined);

  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < columns;) {
      const border = horizontal(r, c), from = c++;
      if (!border) continue;
      while (c < columns && horizontal(r, c) === border) c++;
      const y = centerOf(ys[r]!, border, pixel, begins.y);
      const end = (at: number, sign: 1 | -1, upper: Border, lower: Border) =>
        endOf(centerOfEdge(xs[at]!, heavier(upper, lower), pixel, begins.x), sign, border, upper, lower, pixel);
      const [a, a2] = end(from, -1, up(r, from), down(r, from)), [b, b2] = end(c, 1, up(r, c), down(r, c));
      if (border.style !== 'double') lines.add(border, ['M', a, y], ['L', b, y]);
      else lines.add(border, ['M', a, y - unit], ['L', b, y - unit], ['M', a2, y + unit], ['L', b2, y + unit]);
    }
  }
  for (let c = 0; c <= columns; c++) {
    for (let r = 0; r < rows;) {
      const border = vertical(r, c), from = r++;
      if (!border) continue;
      while (r < rows && vertical(r, c) === border) r++;
      const x = centerOf(xs[c]!, border, pixel, begins.x);
      const end = (at: number, sign: 1 | -1, left: Border, right: Border) =>
        endOf(centerOfEdge(ys[at]!, heavier(left, right), pixel, begins.y), sign, border, left, right, pixel);
      const [a, a2] = end(from, -1, before(from, c), after(from, c)), [b, b2] = end(r, 1, before(r, c), after(r, c));
      if (border.style !== 'double') lines.add(border, ['M', x, a], ['L', x, b]);
      else lines.add(border, ['M', x - unit, a], ['L', x - unit, b], ['M', x + unit, a2], ['L', x + unit, b2]);
    }
  }
}

const centerOfEdge = (edge: number, across: BorderPaint | undefined, pixel: number, begin: number): number =>
  (across ? centerOf(edge, across, pixel, begin) : edge - (edge === begin ? 0 : pixel / 2));

// Where a line ends that runs into others, for both lines of a double one: the outer of these goes around the corner, and
// the inner one stops at the inner one of the line across. `sign` says which way the line leaves its cells.
function endOf(
  center: number, sign: 1 | -1, border: BorderPaint, first: BorderPaint | undefined, second: BorderPaint | undefined, pixel: number,
): readonly [number, number] {
  const across = heavier(first, second), unit = thickness(1, pixel), outer = center + (sign * Math.max(across ? thicknessOf(across, pixel) : 0, unit)) / 2;
  if (border.style !== 'double' || across?.style !== 'double') return [outer, outer];
  const inner = center - (sign * unit) / 2;
  return [first ? inner : outer, second ? inner : outer];
}

// The lines of the grid, where nothing hides them.
export interface HiddenEdges {
  vertical(row: number, column: number): boolean;
  horizontal(row: number, column: number): boolean;
}

export function gridPath(xs: readonly number[], ys: readonly number[], pixel: number, hides: HiddenEdges): PathCommand[] {
  const path: PathCommand[] = [], rows = ys.length - 1, columns = xs.length - 1, back = pixel / 2;
  for (let c = pixel ? 1 : 0; c <= columns; c++) {
    for (let r = 0; r < rows;) {
      if (hides.vertical(r, c)) { r++; continue; }
      const from = r++;
      while (r < rows && !hides.vertical(r, c)) r++;
      path.push(['M', xs[c]! - back, ys[from]!], ['L', xs[c]! - back, ys[r]!]);
    }
  }
  for (let r = pixel ? 1 : 0; r <= rows; r++) {
    for (let c = 0; c < columns;) {
      if (hides.horizontal(r, c)) { c++; continue; }
      const from = c++;
      while (c < columns && !hides.horizontal(r, c)) c++;
      path.push(['M', xs[from]!, ys[r]! - back], ['L', xs[c]!, ys[r]! - back]);
    }
  }
  return path;
}
