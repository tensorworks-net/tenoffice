// The fills of cells. Neighbors of one color become one box, for there to be no seams, and little to paint.
import { type Item, type Paint, type PathCommand, type Rect, rectPath, type Scene, translation } from '../../core/paint/scene.ts';
import { type CellMatrix, slantOf } from './matrix.ts';

// Columns side by side with the same paint, from one row on.
interface Run {
  readonly from: number;
  to: number;
  top: number;
  readonly paint: Paint;
}

const samePaint = (a: Paint, b: Paint): boolean => a === b || (a.type === 'solid' && b.type === 'solid' && a.color.every((part, i) => part === b.color[i]));
const isSame = (a: Run, b: Run): boolean => a.from === b.from && a.to === b.to && samePaint(a.paint, b.paint);

export function paintFills(cells: CellMatrix): Scene {
  const { rows, frame: { pixel } } = cells, paths = new Map<Paint, PathCommand[]>(), own: Item[] = [];
  const add = ({ from, to, top, paint }: Run, bottom: number): void => {
    const first = cells.box(top, from), last = cells.box(bottom, to);
    // The lines of the grid on the left and above belong to the neighbors, and are covered too.
    const box = { x: first.x - pixel, y: first.y - pixel, width: last.x + last.width - first.x + pixel, height: last.y + last.height - first.y + pixel };
    const path = paths.get(paint);
    if (path) path.push(...rectPath(box));
    else paths.set(paint, [...rectPath(box)]);
  };
  let open: Run[] = [];
  for (let r = 0; r <= rows.length; r++) {
    const runs = r < rows.length ? runsOf(cells, r, own) : [];
    for (const run of open) {
      const next = runs.find((other) => isSame(run, other));
      if (next) next.top = run.top;
      else add(run, r - 1);
    }
    open = runs;
  }
  // Patterns go on from cell to cell, and so are counted from the beginning of the sheet.
  const { x, y } = cells.frame.origin;
  const placed = (fill: Paint): Paint => (fill.type === 'pattern' && (x || y) ? { ...fill, transform: translation(-(x % fill.width), -(y % fill.height)) } : fill);
  return [...[...paths].map(([fill, path]): Item => ({ type: 'path', path, fill: placed(fill) })), ...own];
}

// Those of a row. Gradients and slanted cells cannot be joined: they go to `own`.
function runsOf(cells: CellMatrix, r: number, own: Item[]): Run[] {
  const runs: Run[] = [];
  for (let c = 0; c < cells.columns.length; c++) {
    const look = cells.look(r, c)!, { fill } = look;
    if (!fill) continue;
    const merge = cells.mergeAt(r, c), slant = merge ? 0 : slantOf(look, cells.rows[r]!.size);
    if (typeof fill === 'function' || slant) {
      if (cells.together(r, c, r - 1, c) && r > 0 || cells.together(r, c, r, c - 1) && c > 0) continue; // done with the first of the merged cells
      const box = merge ? cells.frame.rect(merge) : cells.box(r, c);
      own.push({ type: 'path', path: slanted(box, slant), fill: typeof fill === 'function' ? fill(box) : fill });
      continue;
    }
    const last = runs.at(-1);
    if (last?.to === c - 1 && samePaint(last.paint, fill)) last.to = c;
    else runs.push({ from: c, to: c, top: r, paint: fill });
  }
  return runs;
}

const slanted = ({ x, y, width, height }: Rect, slant: number): PathCommand[] =>
  [['M', x + slant, y], ['L', x + width + slant, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];
