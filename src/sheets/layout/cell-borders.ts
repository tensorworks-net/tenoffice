// What there is on the edges between cells: of each two neighbors one has its way. Slanted cells have the borders on their
// left, right and top leaning with them.
import { type Edges, edgesOf, heavier, Lines, paintBorders } from './borders.ts';
import type { BorderPaint, Side } from './look.ts';
import { type CellMatrix, slantOf } from './matrix.ts';

// Paints them into `lines`, which may have diagonals already. Tells what is on each edge, for the grid.
export function paintCellBorders(cells: CellMatrix, lines: Lines, separate = false): Edges {
  const { rows, columns, frame: { pixel, begins } } = cells, xs = edgesOf(columns), ys = edgesOf(rows), width = columns.length;
  const verticals: (BorderPaint | undefined)[] = [], horizontals: (BorderPaint | undefined)[] = [];
  // At an Excel page break each page prints its own borders. A viewport still needs
  // the other side of its outermost cells, which may be just outside the view.
  const sideOf = (r: number, c: number, side: Side): BorderPaint | undefined =>
    (separate && (!rows[r] || !columns[c]) ? undefined : cells.at(r, c)?.look.borders?.[side]);
  const slantAt = (r: number, c: number): number => {
    const { look } = cells.at(r, c) ?? {};
    return look ? slantOf(look, rows[r]!.size) : 0;
  };
  rows.forEach(({ start, size }, r) => {
    for (let c = 0; c <= width; c++) {
      const before = sideOf(r, c - 1, 'right'), after = sideOf(r, c, 'left');
      if ((!before && !after) || cells.together(r, c - 1, r, c)) continue;
      const border = heavier(before, after)!, slant = (before && slantAt(r, c - 1)) || (after && slantAt(r, c)) || 0;
      const x = xs[c]! - pixel / 2;
      if (slant) lines.add(border, ['M', x, start + size], ['L', x + slant, start]);
      else verticals[r * (width + 1) + c] = border;
    }
  });
  for (let r = 0; r <= rows.length; r++) {
    for (let c = 0; c < width; c++) {
      const above = sideOf(r - 1, c, 'bottom'), below = sideOf(r, c, 'top');
      if ((!above && !below) || cells.together(r - 1, c, r, c)) continue;
      const slant = below && r < rows.length ? slantAt(r, c) : 0;
      if (slant) lines.add(below!, ['M', xs[c]! + slant, ys[r]! - pixel / 2], ['L', xs[c + 1]! + slant, ys[r]! - pixel / 2]);
      const border = slant ? above : heavier(above, below);
      if (border) horizontals[r * width + c] = border;
    }
  }
  const edges: Edges = { vertical: (r, c) => verticals[r * (width + 1) + c], horizontal: (r, c) => horizontals[r * width + c] };
  if (verticals.length || horizontals.length) paintBorders(lines, edges, xs, ys, begins);
  return edges;
}
