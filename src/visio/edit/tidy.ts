// Drawings that lay themselves out: shapes get places by the lines between them, as a flow chart in layers, as a tree, in a
// circle or in rows. What is in a container is laid out inside of it first, and then the container is as large as that and is
// one shape among the others. Lists keep what is in them, and callouts go along. The lines find new ways afterwards.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { plainText } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf, type PageSize } from '../resolve/pages.ts';
import { alongWith, containersOf, isContainer, membersOf, structureOf } from '../resolve/relations.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { contentsAt, isLocked, nothing, pathTo, putCell, type ShapeSelection } from './context.ts';
import { frameOf, isLine, setFrames, type Framed } from './frames.ts';
import { holdOf, isConnector } from './glue.ts';
import { boxOf, headingEdges, marginOf, outsideOf, shifted } from './structure.ts';
import { framed, inRows, parts, sum, type Box, type Link, type Point, type Spacing } from './tidy/graph.ts';
import { layered } from './tidy/layered.ts';
import { circle, grid } from './tidy/plain.ts';
import { halves, tree, treeOf } from './tidy/tree.ts';
import { letFree } from './ways.ts';

export type TidyHow = 'flow' | 'tree' | 'circle' | 'grid';
export type TidyDirection = 'down' | 'up' | 'right' | 'left' | 'both'; // both: a tree to the right and to the left of its root, as mind maps are
export interface TidyOptions {
  readonly how?: TidyHow;                  // default: flow
  readonly direction?: TidyDirection;      // of a flow or a tree. Default: down
  readonly inner?: Readonly<Record<string, TidyDirection>>; // of what is in a container, by its id. Default: the same
  readonly between?: number;               // points between shapes side by side, and between layers
  readonly layers?: number;
  readonly columns?: number;               // of a grid. Default: so that it is a little wider than high
}

const BETWEEN = 36, LAYERS = 45, ROOM = 18, LEAST = 80; // points; the last is how wide a container is at least, for its heading

// Lays out the selected shapes, those in the selected container, or, if there are not two of them, all on the page.
export function tidyShapes(drawing: VisioDocument, selection: ShapeSelection, page: Path, { how = 'flow', direction = 'down', inner = {}, between = BETWEEN, layers = LAYERS, columns }: TidyOptions = {}): Edit<ShapeSelection> {
  const contents = contentsAt(drawing, page);
  if (!contents) throw new RangeError(`There is no page at ${page.join('/')}`);
  const size = sizeOf(drawing, contents), sheets = pageSheets(drawing, contents), { within, scope } = scopeOf(sheets.shapes, selection, page), isPage = !within && !selection.shapes.length;
  if (scope.size < 2) return nothing(selection);

  // ---- what is where, and what leads to what ----
  const outer = (view: SheetView): SheetView | undefined => containersOf(view).find((one) => scope.has(one) && isOpen(one)), known = new Map<SheetView, readonly SheetView[]>();
  const above = (view: SheetView): readonly SheetView[] => { // the shape and all that it is in, from the outermost on
    let all = known.get(view);
    if (!all) { known.set(view, [view]); const one = outer(view); known.set(view, all = one && !above(one).includes(view) ? [...above(one), view] : [view]); }
    return all;
  };
  const inside = Map.groupBy(scope, (view) => above(view).at(-2)), leads = new Map<SheetView | undefined, { from: SheetView; to: SheetView; ends: readonly [SheetView, SheetView]; label: Box | undefined }[]>(), lines: SheetView[] = [];
  for (const line of sheets.all()) {
    if (!isLine(line) || !isConnector(line)) continue;
    const [from, to] = (['Begin', 'End'] as const).map((end) => { const held = holdOf(line, end); return held && topOf(sheets.get(held.shape), scope); });
    if (!from || !to || from === to) continue;
    lines.push(line);
    const a = above(from), b = above(to), deep = a.findIndex((one, i) => one !== b[i]);
    if (deep < 0 || !a[deep] || !b[deep]) continue; // from a container to what is in it
    const place = a[deep - 1], all = leads.get(place), one = { from: a[deep], to: b[deep], ends: [from, to] as const, label: labelOf(line) };
    if (all) all.push(one); else leads.set(place, [one]);
  }

  // ---- from the inside to the outside ----
  interface Room { readonly views: readonly SheetView[]; readonly places: readonly Point[]; readonly boxes: readonly Box[]; readonly width: number; readonly height: number; readonly stays: readonly SheetView[] }
  const rooms = new Map<SheetView, { readonly room: Room; readonly at: Point; readonly box: Box }>();
  // How far something in a container is from its middle, across the way that all goes
  const beside = (outside: SheetView, view: SheetView, way: TidyDirection): number => {
    let x = 0, y = 0;
    for (const [i, one] of above(view).entries()) {
      const place = rooms.get(one), next = above(view)[i + 1], at = next && place ? place.room.views.indexOf(next) : -1;
      if (one === outside) { x = 0; y = 0; }
      if (place && at >= 0) { x += place.at[0] + place.room.places[at]![0]; y += place.at[1] + place.room.places[at]![1]; }
    }
    if (outside === view) return 0;
    const own = rooms.get(view)?.box ?? boxOf(view, size), all = rooms.get(outside)!.box;
    return way === 'down' || way === 'up' ? x + own.width / 2 - all.width / 2 : y + own.height / 2 - all.height / 2;
  };
  const layOut = (container: SheetView | undefined, way: TidyDirection): Room => {
    const views = inside.get(container) ?? [], boxes = views.map((view): Box => {
      if (!isOpen(view) || !inside.get(view)?.length) return boxOf(view, size);
      const room = layOut(view, entryOf(inner, view.id) ?? (way === 'both' ? 'right' : way)), margin = marginOf(view, size) || 9, { left, top, right, bottom } = headingEdges(view, size);
      const wide = Math.max(room.width, LEAST), box = outsideOf({ x: 0, y: 0, width: wide + 2 * margin, height: room.height + 2 * margin }, { left, top, right, bottom });
      rooms.set(view, { room, at: [left + margin + (wide - room.width) / 2, top + margin], box });
      return box;
    });
    const number = new Map(views.map((view, i) => [view, i])), links = (leads.get(container) ?? []).map(({ from, to, ends: [first, last], label }): Link => ({ from: number.get(from)!, to: number.get(to)!, begins: beside(from, first, way), ends: beside(to, last, way), ...(label && { label }) }));
    const places = lay(boxes, links, { how, direction: way, between, layers, columns, stays: !container && isPage });
    const placed = places.flatMap((place, i) => (place ? [i] : []));
    return { views: placed.map((i) => views[i]!), boxes: placed.map((i) => boxes[i]!), stays: views.filter((_, i) => !places[i]), ...framed(placed.map((i) => places[i]!), placed.map((i) => boxes[i]!)) };
  };
  const whole = layOut(undefined, (within && entryOf(inner, within.id)) ?? direction);

  // ---- and all of them to where they go ----
  const by = new Map<SheetView, readonly [number, number]>(), frames: Framed[] = [], first = whole.views.map((view) => boxOf(view, size)), at = page.slice(0, 2);
  const go = (view: SheetView, [x, y]: Point): void => {
    const old = boxOf(view, size), move = [x - old.x, y - old.y] as const, room = rooms.get(view);
    by.set(view, move);
    if (room) {
      frames.push({ path: pathTo(drawing, at, view.id)!, frame: { ...frameOf(view, size), x, y, width: room.box.width, height: room.box.height } });
      room.room.views.forEach((one, i) => go(one, [x + room.at[0] + room.room.places[i]![0], y + room.at[1] + room.room.places[i]![1]]));
    }
    for (const one of alongWith([view])) if (!by.has(one) && !scope.has(one)) by.set(one, move);
  };
  const [left, top] = cornerFor(first, whole, within ? undefined : size, isPage), laid: Rect = { x: left, y: top, width: whole.width, height: whole.height };
  whole.views.forEach((view, i) => go(view, [left + whole.places[i]![0], top + whole.places[i]![1]]));
  // What is by itself stays where it is, but not under the others
  const moved = whole.stays.filter((view) => { const { x, y, width, height } = boxOf(view, size); return x < laid.x + laid.width + ROOM / 2 && x + width > laid.x - ROOM / 2 && y < laid.y + laid.height + ROOM / 2 && y + height > laid.y - ROOM / 2; });
  const spots = inRows(moved.map((view) => rooms.get(view)?.box ?? boxOf(view, size)), between, Math.max(laid.width, 200));
  moved.forEach((view, i) => go(view, [laid.x + spots[i]![0], laid.y + laid.height + layers + spots[i]![1]]));

  const draft = new Draft(drawing), sized = new Set(frames.map(({ path }) => path.join('/')));
  setFrames(draft, [...frames, ...shifted(by, size, at).filter(({ path }) => !sized.has(path.join('/')))]);
  if (how !== 'grid') for (const line of lines) lead(draft, pathTo(drawing, at, line.id)!, line, how, direction);
  return { ops: draft.ops, selection };
}

// ---- which shapes ----

const isPlaced = (view: SheetView): boolean => !isLine(view) && view.type !== 'guide' && structureOf(view) !== 'callout' && !isLocked(view, 'MoveX') && !isLocked(view, 'MoveY');
// A container that what is in it can be laid out in. A list has its own order.
const isOpen = (view: SheetView): boolean => structureOf(view) === 'container' && !view.is('LockGroup');

function scopeOf(shapes: readonly SheetView[], { shapes: selected }: ShapeSelection, page: Path): { readonly within?: SheetView; readonly scope: ReadonlySet<SheetView> } {
  // What a list holds stays in it, so it goes along
  const listed = new Set(shapes.filter((view) => isContainer(view) && !isOpen(view)).flatMap((view) => alongWith([view]))), all = shapes.filter((view) => isPlaced(view) && !listed.has(view));
  const picked = new Set(selected.flatMap(({ path }) => (path[1] === page[1] && path.length === 4 ? shapes[path[3] as number] ?? [] : []))), wanted = all.filter((view) => picked.has(view)), [first] = wanted;
  const withInner = (views: readonly SheetView[]): Set<SheetView> => { const scope = new Set(views); for (const view of scope) if (isOpen(view)) for (const one of membersOf(view)) if (all.includes(one)) scope.add(one); return scope; };
  if (first && wanted.length === 1 && isOpen(first)) { const scope = withInner([first]); scope.delete(first); return { within: first, scope: withInner([...scope]) }; }
  return { scope: wanted.length > 1 ? withInner(wanted) : selected.length ? new Set() : new Set(all) };
}

// The shape in the scope that something is, or is a part of.
function topOf(view: SheetView | undefined, scope: ReadonlySet<SheetView>): SheetView | undefined {
  for (let one = view; one?.shape; one = one.parent) if (scope.has(one)) return one;
  return undefined;
}

const LETTER = 10;                         // points that the text of a line is counted as high
function labelOf(line: SheetView): Box | undefined {
  const all = line.text ? plainText(line.text).trim() : '', rows = all.split('\n');
  return all ? { width: Math.max(...rows.map((row) => row.length)) * LETTER * 0.55 + 8, height: rows.length * LETTER * 1.3 + 4 } : undefined;
}

// ---- where they go ----

interface How extends Spacing { readonly how: TidyHow; readonly direction: TidyDirection; readonly columns: number | undefined; readonly stays: boolean }

// Where each goes, or undefined of what is to stay where it is.
function lay(given: readonly Box[], links: readonly Link[], { how, direction, between, layers, columns, stays }: How): readonly (Point | undefined)[] {
  const isAside = direction === 'right' || direction === 'left' || direction === 'both', groups = parts(given.length, links), joined = groups.filter((group) => group.length > 1);
  if (!given.length) return [];
  if (how === 'grid' || (!joined.length && how !== 'circle')) return grid(given, between, columns);
  const flip = <B extends Box>(box: B): B => (isAside && how !== 'circle' ? { ...box, width: box.height, height: box.width } : box), boxes = given.map(flip), asked = stays && joined.length ? joined : groups, own = how === 'circle' ? [asked.flat()] : asked;
  const laid = own.map((group) => {
    const number = new Map(group.map((node, i) => [node, i])), some = group.map((node) => boxes[node]!), inner = links.flatMap(({ from, to, label, ...more }): Link[] => { const a = number.get(from), b = number.get(to); return a === undefined || b === undefined ? [] : [{ ...more, from: a, to: b, ...(label && { label: flip(label) }) }]; });
    const places = how === 'circle' ? circle(some, inner, between) : how === 'tree' ? asTree(some, inner, { between, layers }, direction === 'both') : layered(some, inner, { between, layers });
    return { group, some, ...framed(places, some) };
  });
  const most = Math.max(...laid.map(({ width }) => width), Math.sqrt(sum(laid.map(({ width, height }) => (width + between) * (height + between)))) * 1.5), corners = inRows(laid, between * 1.5, most), all = new Array<Point | undefined>(given.length);
  laid.forEach(({ group, places }, i) => places.forEach(([x, y], k) => { all[group[k]!] = [corners[i]![0] + x, corners[i]![1] + y]; }));
  if (how === 'circle' || direction === 'down') return all;
  const end = Math.max(...all.map((place, i) => (place ? place[1] + boxes[i]!.height : 0)));
  return all.map((place, i): Point | undefined => { if (!place) return undefined; const [x, y] = place, back = end - y - boxes[i]!.height; return direction === 'up' ? [x, back] : direction === 'left' ? [back, x] : [y, x]; });
}

function asTree(boxes: readonly Box[], links: readonly Link[], spacing: Spacing, isBoth: boolean): readonly Point[] {
  const labels = Math.max(0, ...links.map(({ label }) => label?.height ?? 0)), wide = { ...spacing, layers: spacing.layers + (labels ? labels + 8 : 0) }, whole = treeOf(boxes.length, links), [root] = whole.roots;
  if (!isBoth || root === undefined || whole.children[root]!.length < 2) return tree(boxes, whole, wide);
  const second = halves(whole, root), side = (isSecond: boolean): readonly Point[] => tree(boxes, { roots: [root], children: whole.children.map((all, i) => (i === root ? all.filter((one) => second.has(one) === isSecond) : all)) }, wide);
  const after = side(false), before = side(true), behind = new Set<number>(second);
  for (const node of behind) for (const one of whole.children[node]!) behind.add(one); // it grows as this goes on
  const middle = (places: readonly Point[]): Point => [places[root]![0], places[root]![1]], [ax] = middle(after), [bx] = middle(before);
  return boxes.map(({ height }, i): Point => (behind.has(i) ? [before[i]![0] - bx, boxes[root]!.height - before[i]![1] - height] : [after[i]![0] - ax, after[i]![1]]));
}

// Where all of it begins: where it did before, as far as it has room on the page there.
function cornerFor(before: readonly Rect[], { width, height }: Box, page: PageSize | undefined, isPage: boolean): Point {
  if (!before.length) return [ROOM, ROOM];
  const x = Math.min(...before.map((box) => box.x)), y = Math.min(...before.map((box) => box.y)), right = Math.max(...before.map((box) => box.x + box.width)), bottom = Math.max(...before.map((box) => box.y + box.height));
  if (!page) return [x, y];
  const within = (at: number, long: number, room: number): number => Math.max(ROOM, Math.min(at, room - ROOM - long)), middle = isPage ? page.width / 2 : (x + right) / 2;
  return [within(middle - width / 2, width, page.width), within(isPage ? y : (y + bottom) / 2 - height / 2, height, page.height)];
}

// ---- the lines ----

const CODES = { flow: { down: 5, right: 6, both: 6, up: 12, left: 13 }, tree: { down: 7, right: 8, both: 8, up: 14, left: 15 } } as const, STRAIGHT = 16;

// Lines go as it is usual there: from below a shape to above the next, or straight across a circle.
function lead(draft: Draft<VisioDocument>, path: Path, line: SheetView, how: TidyHow, direction: TidyDirection): void {
  const style = line.number('ShapeRouteStyle') || line.page.sheet.number('RouteStyle'), isDirect = style === 2 || style === STRAIGHT, code = how === 'circle' ? STRAIGHT : isDirect || how === 'grid' ? undefined : CODES[how][direction];
  if (code !== undefined && code !== line.number('ShapeRouteStyle')) putCell(draft, path, placeOf('ShapeRouteStyle'), { value: code });
  letFree(draft, path, line);
}
