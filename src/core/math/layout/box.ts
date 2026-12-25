// What formulas are built of: boxes with a baseline, which hold things to draw and other boxes. All lengths are points,
// heights go up from the baseline, and places in a scene go down from it.
import { rectPath, type Item, type Paint, type PathItem, type Scene } from '../../paint/scene.ts';
import type { RowPath } from '../model.ts';
import { scaledPath } from './face.ts';

export interface Box {
  readonly width: number;
  readonly ascent: number;                 // of what one sees of it
  readonly descent: number;
  readonly items?: Scene;                  // from the start of its baseline
  readonly letters?: boolean;              // its items are letters, which are not turned over in formulas from right to left
  readonly parts?: readonly Part[];
  readonly row?: RowPlaces;
  readonly correction?: number;            // how far its last letter leans out over its width
}
export interface Part {
  readonly box: Box;
  readonly x: number;
  readonly y: number;                      // of its baseline, below that of what it is in
}

// Where the caret can be in a row: the offsets, and how far they are from its start.
export interface RowPlaces {
  readonly path: RowPath;
  readonly stops: readonly Stop[];
  readonly size: number;                   // of letters in it, for how high a caret is
}
export interface Stop {
  readonly offset: number;
  readonly x: number;
}

export const EMPTY: Box = { width: 0, ascent: 0, descent: 0 };

// Boxes put together: as high as the highest, and as wide as is said or as they need.
export function assemble(parts: readonly Part[], own: Partial<Box> = {}): Box {
  let width = 0, ascent = -Infinity, descent = -Infinity;
  for (const { box, x, y } of parts) {
    width = Math.max(width, x + box.width);
    if (box.ascent === 0 && box.descent === 0 && !box.width) continue; // nothing to see
    ascent = Math.max(ascent, box.ascent - y);
    descent = Math.max(descent, box.descent + y);
  }
  if (ascent === -Infinity) ascent = descent = 0;
  return { width, ascent, descent, parts, ...own };
}

export const at = (box: Box, x = 0, y = 0): Part => ({ box, x, y });

// A bar whose lower edge is on the baseline.
export const bar = (width: number, thickness: number, fill: Paint): Box => ({
  width, ascent: thickness, descent: 0, items: [{ type: 'path', path: rectPath({ x: 0, y: -thickness, width, height: thickness }), fill }],
});

// ---- to a scene ----

export interface PlacedRow extends RowPlaces {
  readonly x: number;
  readonly y: number;                      // of its baseline, from the top of the scene
  readonly width: number;
  readonly ascent: number;
  readonly descent: number;
  readonly rtl?: boolean;                  // x is its right end, where it begins
}

export interface Flat {
  readonly items: Scene;
  readonly rows: readonly PlacedRow[];     // the outer ones before those in them
}

// Everything in a box, with places counted from the point its baseline starts at. From right to left it is all mirrored,
// but the letters.
export function flatten(box: Box, x: number, y: number, rtl: boolean): Flat {
  const items: Item[] = [], rows: PlacedRow[] = [];
  const visit = (inner: Box, left: number, base: number): void => {
    if (inner.row) {
      rows.push({ ...inner.row, x: rtl ? left + inner.width : left, y: base, width: inner.width, ascent: inner.ascent, descent: inner.descent, ...(rtl && { rtl }) });
    }
    for (const item of inner.items ?? []) add(items, rtl ? mirrored(item, inner, left, base) : moved(item, left, base));
    for (const { box: part, x: right, y: down } of inner.parts ?? []) visit(part, rtl ? left + inner.width - right - part.width : left + right, base + down);
  };
  visit(box, x, y);
  return { items, rows };
}

function moved(item: Item, dx: number, dy: number): Item {
  switch (item.type) {
    case 'text': return { ...item, x: item.x + dx, y: item.y + dy };
    case 'path': return { ...item, path: scaledPath(item.path, 1, 1, dx, dy) };
    case 'image': return { ...item, bounds: { ...item.bounds, x: item.bounds.x + dx, y: item.bounds.y + dy } };
    case 'group': {
      const [a, b, c, d, e, f] = item.transform ?? [1, 0, 0, 1, 0, 0];
      return { ...item, transform: [a, b, c, d, e + dx, f + dy] };
    }
  }
}

function mirrored(item: Item, { width, letters }: Box, dx: number, dy: number): Item {
  if (item.type === 'path' && !letters) return { ...item, path: scaledPath(item.path, -1, 1, dx + width, dy) };
  if (item.type === 'text') return { ...item, x: dx + width - item.x - item.width, y: item.y + dy, rtl: true };
  return moved(item, dx, dy);
}

// Shapes that follow each other in the same color are one: a formula has many small ones.
function add(items: Item[], item: Item): void {
  const last = items.at(-1);
  if (item.type === 'path' && last?.type === 'path' && joinable(last, item)) items[items.length - 1] = { ...last, path: [...last.path, ...item.path] };
  else items.push(item);
}
const joinable = (a: PathItem, b: PathItem): boolean => a.fill === b.fill && a.fill !== undefined && !a.stroke && !b.stroke && !a.rule && !b.rule;
