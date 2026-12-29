// The same distances everywhere, two shapes that change places, and a shape that is put onto a line.
import type { Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { VisioDocument } from '../model.ts';
import { INCH, sizeOf } from '../resolve/pages.ts';
import { alongWith, containersOf, isContainer, structureOf } from '../resolve/relations.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { contentsAt, isLocked, newId, nothing, pathTo, pickedIn, viewAt, type Command, type ShapeSelection } from './context.ts';
import { isLine, setFrames } from './frames.ts';
import { cornersOf, hold, holdOf, isConnector, wayOnPage } from './glue.ts';
import { idsOf, renumbered } from './refs.ts';
import type { Point } from './route.ts';
import { boxOf, shifted } from './structure.ts';

const isMovable = (view: SheetView): boolean => !isLine(view) && view.type !== 'guide' && structureOf(view) !== 'callout' && !isLocked(view, 'MoveX') && !isLocked(view, 'MoveY');

// Moves shapes by so much each, with what is in them and what is said about them.
function shift(drawing: VisioDocument, selection: ShapeSelection, page: Path, by: ReadonlyMap<SheetView, readonly [number, number]>): ReturnType<Command> {
  const all = new Map(by), draft = new Draft(drawing);
  for (const [view, move] of by) for (const one of alongWith([view])) if (!all.has(one)) all.set(one, move);
  setFrames(draft, shifted(all, sizeOf(drawing, contentsAt(drawing, page)!), page));
  return { ops: draft.ops, selection };
}

// ---- distances ----

export interface SpaceOptions { readonly gap?: number; readonly align?: boolean; readonly page?: Path } // points between shapes; whether those that nearly stand in line are put in line first; which page, if none are selected

const GAP = 0.5 * INCH, NEAR = 0.35;       // and what part of a shape's size it may be off

// Puts the selected shapes, or all of a page, in line with those that they are nearly in line with, and leaves the same distance
// between all that stand beside each other or above each other.
export function spaceShapes(drawing: VisioDocument, selection: ShapeSelection, { gap = GAP, align = true, page: whole = ['pages', 0] }: SpaceOptions = {}): ReturnType<Command> {
  const picked = pickedIn(drawing, selection).filter(({ path }) => path.length === 4), page = picked[0]?.path.slice(0, 2) ?? whole, contents = contentsAt(drawing, page);
  if (!contents) return nothing(selection);
  const wanted = picked.length > 1 ? picked.map(({ view }) => view) : selection.shapes.length ? [] : [...pageSheets(drawing, contents).shapes], among = new Set(wanted), views = wanted.filter((view) => isMovable(view) && !containersOf(view).some((one) => among.has(one)));
  if (views.length < 2) return nothing(selection);
  const size = sizeOf(drawing, contents), boxes = views.map((view) => boxOf(view, size)), xs = spaced(boxes.map((box) => ({ at: box.x, long: box.width, from: box.y, to: box.y + box.height })), gap, align), ys = spaced(boxes.map((box) => ({ at: box.y, long: box.height, from: box.x, to: box.x + box.width })), gap, align);
  return shift(drawing, selection, page, new Map(views.map((view, i) => [view, [xs[i]! - boxes[i]!.x, ys[i]! - boxes[i]!.y]])));
}

interface Span { readonly at: number; readonly long: number; readonly from: number; readonly to: number } // where it stands along the way, how long it is there, and from where to where it reaches across

// Where each stands along one way: those with nearly the same middle as one, and each of these after those that it stands behind.
function spaced(spans: readonly Span[], gap: number, align: boolean): readonly number[] {
  const middle = ({ at, long }: Span): number => at + long / 2, order = spans.map((_, i) => i).sort((a, b) => middle(spans[a]!) - middle(spans[b]!)), rows: number[][] = [];
  for (const i of order) {
    const last = rows.at(-1), first = last && spans[last[0]!]!, isClose = first && align && middle(spans[i]!) - middle(first) <= NEAR * Math.min(first.long, spans[i]!.long) && !last.some((k) => overlaps(spans[k]!, spans[i]!));
    if (isClose) last.push(i); else rows.push([i]);
  }
  const middles = rows.map((row) => row.reduce((sum, i) => sum + middle(spans[i]!), 0) / row.length), placed: number[] = [];
  for (const [i, row] of rows.entries()) {
    let least = -Infinity;
    for (let k = 0; k < i; k++) for (const a of rows[k]!) for (const b of row) if (overlaps(spans[a]!, spans[b]!)) least = Math.max(least, placed[k]! + (spans[a]!.long + spans[b]!.long) / 2 + gap);
    placed.push(least === -Infinity ? Math.max(middles[i]!, i && placed.length ? Math.min(...placed) : -Infinity) : least);
  }
  const all = new Array<number>(spans.length);
  rows.forEach((row, i) => { for (const one of row) all[one] = placed[i]! - spans[one]!.long / 2; });
  return all;
}
const overlaps = (a: Span, b: Span): boolean => a.from < b.to - 1 && b.from < a.to - 1;

// ---- changing places ----

// Two shapes change places. The lines that hold on to them go with them.
export const swapShapes: Command = (drawing, selection) => {
  const picked = pickedIn(drawing, selection).filter(({ view }) => isMovable(view)), [a, b] = picked;
  if (picked.length !== 2 || !a || !b || a.path.length !== 4 || a.path[1] !== b.path[1] || b.path.length !== 4) return nothing(selection);
  if (alongWith([a.view]).includes(b.view) || alongWith([b.view]).includes(a.view)) return nothing(selection); // one is in the other
  const size = sizeOf(drawing, a.view.page.contents), [one, two] = [a, b].map(({ view }) => { const { x, y, width, height } = boxOf(view, size); return [x + width / 2, y + height / 2] as const; }) as [Point, Point];
  return shift(drawing, selection, a.path.slice(0, 2), new Map([[a.view, [two[0] - one[0], two[1] - one[1]]], [b.view, [one[0] - two[0], one[1] - two[1]]]]));
};

// ---- onto a line ----

const ON = 6;                              // points from the middle of a shape to a line that it is on

// The line that a shape is on, in the front: one that leads from one shape to another, neither of which is it.
export function lineUnder(drawing: VisioDocument, path: Path): Path | undefined {
  const view = viewAt(drawing, path);
  if (!view?.shape || path.length !== 4 || !isMovable(view) || isContainer(view)) return undefined;
  const page = sizeOf(drawing, view.page.contents), { x, y, width, height } = boxOf(view, page), middle: Point = [x + width / 2, y + height / 2], own = new Set(idsOf([view.shape]));
  for (const line of [...view.page.shapes].toReversed()) {
    if (!isLine(line) || !isConnector(line) || line.value('ShapeSplittable') === 0) continue;
    const ends = [holdOf(line, 'Begin'), holdOf(line, 'End')];
    if (ends.some((end) => !end || own.has(end.shape))) continue;
    const points = wayOnPage(line, page)?.points ?? [];
    if (points.some((point, i) => i > 0 && distanceTo(points[i - 1]!, point, middle) < Math.max(ON, Math.min(width, height) / 4))) return pathTo(drawing, path, line.id);
  }
  return undefined;
}

function distanceTo([ax, ay]: Point, [bx, by]: Point, [x, y]: Point): number {
  const dx = bx - ax, dy = by - ay, long = dx * dx + dy * dy, share = long ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
  return Math.hypot(ax + dx * share - x, ay + dy * share - y);
}

// Puts a shape onto a line: it ends at the shape then, and another one like it goes on from there. The shape is moved a little so
// that the line leads straight through it.
export function insertOnLine(drawing: VisioDocument, path: Path, line: Path): ReturnType<Command> {
  const view = viewAt(drawing, path), under = viewAt(drawing, line), selection: ShapeSelection = { shapes: [{ path }] }, to = under && holdOf(under, 'End');
  if (!view?.shape || !under?.shape || !to || path.length !== 4 || line.length !== 4 || path[1] !== line[1] || isLine(view) || isLocked(under, 'End')) return nothing(selection);
  const page = path.slice(0, 2), size = sizeOf(drawing, view.page.contents), points = cornersOf(under, size) ?? [], { x, y, width, height } = boxOf(view, size), middle: Point = [x + width / 2, y + height / 2];
  const draft = new Draft(drawing), at = Number(line[3]), first = Number(newId(contentsAt(drawing, page)!)), ids = new Map(idsOf([under.shape]).map((id, i) => [id, String(first + i)])), { uniqueId: _, text: __, ...copy } = renumbered(under.shape, ids, true);
  draft.insert([...page, 'shapes'], at + 1, [{ ...copy, ...(copy.name && { name: copy.name.replace(/\.\d+$/, `.${first}`) }) }]);
  const next: Path = [...page, 'shapes', at + 1];
  hold(draft, next, 'Begin', { shape: view.id });
  hold(draft, next, 'End', to);
  hold(draft, line, 'End', { shape: view.id });
  // Onto the piece of the line that it is nearest to
  const near = points.flatMap((point, i) => (i ? [{ a: points[i - 1]!, b: point, off: distanceTo(points[i - 1]!, point, middle) }] : [])).reduce<{ a: Point; b: Point; off: number } | undefined>((best, one) => (!best || one.off < best.off ? one : best), undefined);
  if (near && isMovable(view)) {
    const isUpright = Math.abs(near.a[0] - near.b[0]) < 0.05, by = isUpright ? [near.a[0] - middle[0], 0] as const : [0, near.a[1] - middle[1]] as const, own = [view, ...alongWith([view])];
    setFrames(draft, shifted(new Map(own.map((one) => [one, by])), size, page));
  }
  const moved = Number(path[3]) > at ? Number(path[3]) + 1 : Number(path[3]);
  return { ops: draft.ops, selection: { shapes: [{ path: [...page, 'shapes', moved] }] } };
}
