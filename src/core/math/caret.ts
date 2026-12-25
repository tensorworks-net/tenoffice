// Where the caret is in an equation: which place is at a point, where a place is, what a selection covers, and where the
// arrow keys lead. Places are of the model (a row and an offset), points are of its layout.
import type { Rect } from '../paint/scene.ts';
import type { EquationLayout, PlacedRow } from './layout.ts';
import { isHiddenPart, isStructure, partsOf, rowAt, rowLength, structureAt, type Equation, type MathNode, type MathPlace, type Row, type RowPath } from './model.ts';

type Laid = Pick<EquationLayout, 'rows'>;

const isSame = (a: RowPath, b: RowPath): boolean => a.length === b.length && a.every((step, i) => step === b[i]);
const stopX = ({ x, rtl }: PlacedRow, at: number): number => (rtl ? x - at : x + at);
const left = (row: PlacedRow): number => (row.rtl ? row.x - row.width : row.x);

// ---- between points and places ----

// As high as what is in the row, but never lower than a letter.
const high = ({ y, ascent, descent, size }: PlacedRow): { readonly y: number; readonly height: number } => {
  const up = Math.max(ascent, size * 0.75), down = Math.max(descent, size * 0.2);
  return { y: y - up, height: up + down };
};

export function caretAt({ rows }: Laid, { row, offset }: MathPlace): Rect | undefined {
  // Where a row goes on in another line, its place is at the start of that.
  const own = rows.filter(({ path, stops }) => isSame(path, row) && offset >= stops[0]!.offset && offset <= stops.at(-1)!.offset).at(-1);
  const stop = own?.stops.findLast((each) => each.offset <= offset);
  return own && stop && { x: stopX(own, stop.x), width: 0, ...high(own) };
}

// The nearest place to a point: in the innermost row that has the point in it, or else in the one that is nearest.
export function placeAt({ rows }: Laid, x: number, y: number): MathPlace | undefined {
  let best: PlacedRow | undefined, least = Infinity;
  for (const row of rows) {
    const { y: top, height } = high(row), from = left(row), slack = row.size * 0.1;
    const across = Math.max(from - slack - x, x - from - row.width - slack, 0), along = Math.max(top - y, y - top - height, 0);
    const distance = Math.hypot(across, along);
    // Those inside come after those they are in, and win if they are as near.
    if (distance <= least) [best, least] = [row, distance];
  }
  return best && { row: best.path, offset: nearestStop(best, x) };
}
function nearestStop(row: PlacedRow, x: number): number {
  let best = row.stops[0]!;
  for (const stop of row.stops) if (Math.abs(stopX(row, stop.x) - x) < Math.abs(stopX(row, best.x) - x)) best = stop;
  return best.offset;
}

// ---- selections ----

export interface MathSelection {
  readonly anchor: MathPlace;
  readonly focus: MathPlace;
}
export interface MathRange {
  readonly row: RowPath;
  readonly start: number;
  readonly end: number;
}

// What is selected is part of one row: where the ends are in different ones, all of the structures between them.
export function selectedRange({ anchor, focus }: MathSelection): MathRange {
  const [a, b] = [[...anchor.row, anchor.offset], [...focus.row, focus.offset]];
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++;
  // A row's path has an odd length: its line, and pairs of an offset and a part.
  const depth = Math.min(shared % 2 ? shared : shared - 1, anchor.row.length, focus.row.length);
  if (depth < 1) return { row: anchor.row, start: anchor.offset, end: anchor.offset }; // in different lines, which are equations of their own
  const span = (row: RowPath, offset: number): readonly [number, number] => (row.length > depth ? [row[depth]!, row[depth]! + 1] : [offset, offset]);
  const [from, to] = [span(anchor.row, anchor.offset), span(focus.row, focus.offset)];
  return { row: anchor.row.slice(0, depth), start: Math.min(from[0], to[0]), end: Math.max(from[1], to[1]) };
}

export function selectionRects({ rows }: Laid, selection: MathSelection): Rect[] {
  const { row, start, end } = selectedRange(selection);
  if (start === end) return [];
  return rows.filter(({ path }) => isSame(path, row)).flatMap((own) => {
    const from = Math.max(start, own.stops[0]!.offset), to = Math.min(end, own.stops.at(-1)!.offset);
    if (from >= to) return [];
    const at = (offset: number): number => stopX(own, own.stops.findLast((stop) => stop.offset <= offset)!.x);
    const [a, b] = [at(from), at(to)];
    return [{ x: Math.min(a, b), width: Math.abs(b - a), ...high(own) }];
  });
}

// ---- the arrow keys ----

export type MathDirection = 'left' | 'right' | 'up' | 'down';

const visibleParts = (node: MathNode | undefined): number[] =>
  (isStructure(node) ? partsOf(node).flatMap((_, i) => (isHiddenPart(node, i) ? [] : [i])) : []);

// The next place, in the order one reads and writes: through all the parts of a structure. Nothing at the ends of the equation.
export function nextPlace(equation: Equation, { row, offset }: MathPlace, forward: boolean): MathPlace | undefined {
  const own = rowAt(equation, row) ?? [], edge = (path: RowPath): MathPlace => ({ row: path, offset: forward ? 0 : rowLength(rowAt(equation, path) ?? []) });
  if (forward ? offset < rowLength(own) : offset > 0) {
    const at = forward ? offset : previousOffset(own, offset), parts = visibleParts(structureAt(own, at));
    if (parts.length) return edge([...row, at, forward ? parts[0]! : parts.at(-1)!]);
    return { row, offset: forward ? nextOffset(own, offset) : at };
  }
  if (row.length < 3) {
    const line = row[0]! + (forward ? 1 : -1);
    return equation.lines[line] && edge([line]);
  }
  const outer = row.slice(0, -2), at = row.at(-2)!, parts = visibleParts(structureAt(rowAt(equation, outer) ?? [], at));
  const next = parts[parts.indexOf(row.at(-1)!) + (forward ? 1 : -1)];
  return next === undefined ? { row: outer, offset: forward ? at + 1 : at } : edge([...outer, at, next]);
}

const textAround = (row: Row, offset: number): readonly [text: string, at: number] => {
  let start = 0;
  for (const node of row) {
    const length = node.type === 'run' ? node.text.length : node.type === 'kept' ? 0 : 1;
    if (node.type === 'run' && offset >= start && offset < start + length) return [node.text, offset - start];
    start += length;
  }
  return ['', 0];
};
// A letter outside of the first plane has two units, and marks go with the letter they are on.
export function nextOffset(row: Row, offset: number): number {
  const [text, at] = textAround(row, offset);
  return offset + (/^.\p{M}*/su.exec(text.slice(at))?.[0].length ?? 1);
}
export function previousOffset(row: Row, offset: number): number {
  const [text, at] = textAround(row, offset - 1);
  return offset - (/.\p{M}*$/su.exec(text.slice(0, at + 1))?.[0].length ?? 1);
}

// To the left and right by what one sees, up and down to the part of a structure, or the line, that is there. Nothing where
// the caret leaves the equation.
export function movePlace(equation: Equation, laid: Laid, place: MathPlace, direction: MathDirection): MathPlace | undefined {
  if (direction === 'left' || direction === 'right') {
    const isRtl = laid.rows.some(({ rtl }) => rtl), forward = (direction === 'right') !== isRtl;
    // Places that are not drawn are passed by.
    for (let next = nextPlace(equation, place, forward); next; next = nextPlace(equation, next, forward)) if (caretAt(laid, next)) return next;
    return undefined;
  }
  const caret = caretAt(laid, place);
  if (!caret) return undefined;
  const middle = caret.y + caret.height / 2, up = direction === 'up';
  const from = laid.rows.findLast(({ path, stops }) => isSame(path, place.row) && place.offset >= stops[0]!.offset && place.offset <= stops.at(-1)!.offset)!;
  // First among the parts of the structure it is in, then of those around that, at last the lines.
  for (let depth = place.row.length; depth >= 1; depth -= 2) {
    const around = place.row.slice(0, Math.max(0, depth - 2)), at = depth > 1 ? place.row[depth - 2] : undefined;
    let best: PlacedRow | undefined, least = Infinity;
    for (const row of laid.rows) {
      const isPart = depth > 1 ? row.path.length === depth && isSame(row.path.slice(0, depth - 2), around) && row.path[depth - 2] === at : row.path.length === 1;
      const own = high(row), its = own.y + own.height / 2, distance = up ? middle - its : its - middle;
      if (!isPart || row === from || distance < row.size * 0.15) continue;
      const aside = Math.max(left(row) - caret.x, caret.x - left(row) - row.width, 0), far = distance + aside * 2;
      if (far < least) [best, least] = [row, far];
    }
    if (best) return { row: best.path, offset: nearestStop(best, caret.x) };
  }
  return undefined;
}
