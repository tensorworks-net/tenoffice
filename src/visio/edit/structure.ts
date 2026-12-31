// What follows for containers, lists and callouts when a drawing has changed: a container grows with what is in it, a list puts
// its items in a row again, a callout points to where its shape is now. `settled` sees to it, whatever command it was.
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { boundsOf } from '../../core/drawing/edit/transform.ts';
import { union } from '../../core/paint/bounds.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { entryOf } from '../../core/entries.ts';
import { placeOf } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import type { Cell, Contents, VisioDocument, VisioShape } from '../model.ts';
import { sizeOf, type PageSize } from '../resolve/pages.ts';
import { alongWith, calloutsOf, isContainer, RELATION, relationsIn, relationsOf, standingOn, structureOf, targetOf, userCell, type Relations } from '../resolve/relations.ts';
import { byId, pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { fromPage, toPage } from '../resolve/transform.ts';
import { isGuarded, isLocked, pathTo, pickedIn, placeIn, putCell, rounded, selectShapes, type Picked } from './context.ts';
import { frameOf, isLine, pointInDrawing, pointOnPage, setFrames, type Framed } from './frames.ts';
import { edgeOf, holdOf, isCopy, isWhereItWas, meets, type End } from './glue.ts';
import { related } from './refs.ts';

// ---- what a container says of itself ----

export type ContainerSize = 'fixed' | 'grow' | 'fit'; // it stays as it is, gets larger as it has to, or is always as large as what is in it
export type ListDirection = 'right' | 'left' | 'down' | 'up';
export const SIZES: readonly ContainerSize[] = ['fixed', 'grow', 'fit'], DIRECTIONS: readonly ListDirection[] = ['right', 'left', 'down', 'up']; // by the numbers in the cells

const numberIn = (view: SheetView, row: string): number => view.number(userCell(row));
export const marginOf = (view: SheetView, { scale }: PageSize): number => numberIn(view, 'msvSDContainerMargin') * scale;
export const spacingOf = (view: SheetView, { scale }: PageSize): number => numberIn(view, 'msvSDListSpacing') * scale;
export const sizeModeOf = (view: SheetView): ContainerSize => SIZES[numberIn(view, 'msvSDContainerResize')] ?? 'fixed';
export const directionOf = (view: SheetView): ListDirection => DIRECTIONS[numberIn(view, 'msvSDListDirection')] ?? 'right';
export const alignOf = (view: SheetView): 0 | 1 | 2 => { const align = numberIn(view, 'msvSDListAlignment'); return align === 1 || align === 2 ? align : 0; };
// Its members are who they are.
export const isMembershipLocked = (view: SheetView): boolean => view.is(userCell('msvSDContainerLocked'));

export interface Edges { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export const headingsOf = (view: SheetView): readonly SheetView[] => view.shapes.filter((one) => structureOf(one) === 'heading');
// What its headings take away from the room in it. They say on which side of them that is.
export function headingEdges(view: SheetView, page: PageSize): Edges {
  const { x, y, width, height } = frameOf(view, page), edges = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const heading of headingsOf(view)) {
    const own = boundsOf(frameOf(heading, page));
    switch (heading.string(userCell('msvSDContainerHeadingEdge')).toLowerCase()) {
      case 'bottom': edges.top = Math.max(edges.top, own.y + own.height - y); break;
      case 'top': edges.bottom = Math.max(edges.bottom, y + height - own.y); break;
      case 'right': edges.left = Math.max(edges.left, own.x + own.width - x); break;
      case 'left': edges.right = Math.max(edges.right, x + width - own.x); break;
      default:
    }
  }
  return edges;
}
export const insideOf = ({ x, y, width, height }: Rect, { left, top, right, bottom }: Edges): Rect => ({ x: x + left, y: y + top, width: Math.max(0, width - left - right), height: Math.max(0, height - top - bottom) });
export const outsideOf = ({ x, y, width, height }: Rect, { left, top, right, bottom }: Edges): Rect => ({ x: x - left, y: y - top, width: width + left + right, height: height + top + bottom });
const evenly = (by: number): Edges => ({ left: by, top: by, right: by, bottom: by });

export const boxOf = (view: SheetView, page: PageSize): Rect => boundsOf(frameOf(view, page));
const freeEnds = (view: SheetView): End[] => (['Begin', 'End'] as const).filter((end) => !holdOf(view, end));
// Lines between shapes go where these go, and say nothing about how large a container has to be.
const counts = (view: SheetView): boolean => !isLine(view) || freeEnds(view).length === 2;

// How far each shape goes when some of them do, as frames.
export function shifted(views: ReadonlyMap<SheetView, readonly [dx: number, dy: number]>, page: PageSize, at: Path): Framed[] {
  return [...views].flatMap(([view, [dx, dy]]) => {
    const place = placeIn(view.page.contents, view.id), ends = isLine(view) ? freeEnds(view) : undefined;
    if (!place || (!dx && !dy) || ends?.length === 0) return [];
    const frame = frameOf(view, page);
    return [{ path: [...at, ...place], frame: { ...frame, x: frame.x + dx, y: frame.y + dy }, ...(ends && { ends }) }];
  });
}

// What is copied or deleted with some shapes: what is in them, their callouts, and the lines between what is in them.
export function withContents(drawing: VisioDocument, picked: readonly Picked[]): readonly Picked[] {
  const more = alongWith(picked.map(({ view }) => view));
  if (!more.length) return picked;
  const all = new Set([...picked.map(({ view }) => view), ...more]), inside = new Set(more), paths = (views: Iterable<SheetView>): Path[] => [...views].flatMap((view) => { const place = placeIn(view.page.contents, view.id); return place ? [[...picked[0]!.path.slice(0, 2), ...place]] : []; });
  const lines = [...picked[0]!.view.page.all()].filter((view) => {
    if (all.has(view) || !isLine(view)) return false;
    const [begin, end] = (['Begin', 'End'] as const).map((one) => { const to = holdOf(view, one); return to && view.page.get(to.shape); });
    return begin !== undefined && end !== undefined && all.has(begin) && all.has(end) && (inside.has(begin) || inside.has(end));
  });
  return pickedIn(drawing, selectShapes(...picked.map(({ path }) => path), ...paths(more), ...paths(lines)));
}

// ---- both sides say the same ----

function agree(draft: Draft<VisioDocument>, at: Path, sheets: PageSheets): void {
  const { members, items, callouts } = standingOn(sheets), ids = (views: readonly SheetView[] = []): string[] => views.map(({ id }) => id);
  for (const view of sheets.all()) {
    const own = relationsOf(view), list = ids(items.get(view.id)), all = members.get(view.id), about = callouts.get(view.id);
    if (!own.size && !all && !about) continue;
    const wanted = new Map<number, readonly string[]>([...own].map(([kind, others]) => [kind, others.filter((id) => id !== view.id && sheets.get(id))]));
    const inList = list.length ? new Set(list) : undefined, rest = inList ? ids(all).filter((id) => !inList.has(id)) : ids(all);
    for (const [kind, now] of [[RELATION.items, list], [RELATION.members, rest], [RELATION.callouts, ids(about)]] as const) if (now.length || wanted.has(kind)) wanted.set(kind, now);
    if (isSame(own, wanted)) continue;
    const place = placeIn(sheets.contents, view.id);
    if (place) putCell(draft, [...at, ...place], placeOf('Relationships'), related(wanted));
  }
}
const isSame = (a: Relations, b: Relations): boolean => [...new Set([...a.keys(), ...b.keys()])].every((kind) => { const one = a.get(kind) ?? [], other = b.get(kind) ?? []; return one.length === other.length && one.every((id, i) => id === other[i]); });

// ---- how large, and where ----

// Which pages have changed, but for copies of others.
function* changedPages(draft: Draft<VisioDocument>, before: VisioDocument): Generator<{ readonly at: Path; readonly page: Contents; readonly sheets: PageSheets; readonly past: PageSheets | undefined }> {
  const { document } = draft, previous = byId(before.pages);
  for (const [index, page] of document.pages.entries()) {
    const old = previous.get(page.id);
    if (old !== page && !(old === undefined && isCopy(before, page))) yield { at: ['pages', index], page, sheets: pageSheets(document, page), past: old && pageSheets(before, old) };
  }
}

export function arrangeContainers(draft: Draft<VisioDocument>, before: VisioDocument): boolean {
  let any = false;
  for (const { at, page, sheets, past } of changedPages(draft, before)) {
    if (![...sheets.all()].some((view) => entryOf(view.sheet.cells, 'Relationships')?.formula !== undefined)) continue;
    agree(draft, at, sheets);
    const framed = arranged(sheets, past, sizeOf(draft.document, page), at);
    if (framed.length) { setFrames(draft, framed); any = true; }
  }
  return any;
}

function arranged(sheets: PageSheets, past: PageSheets | undefined, page: PageSize, at: Path): Framed[] {
  const { members, items } = standingOn(sheets), was = past && standingOn(past), shifts = new Map<SheetView, readonly [number, number]>(), sizes = new Map<SheetView, Rect>(), seen = new Set<SheetView>();
  const boxNow = (view: SheetView): Rect => { const size = sizes.get(view), [dx, dy] = shifts.get(view) ?? [0, 0], box = size ?? boxOf(view, page); return size ? box : { ...box, x: box.x + dx, y: box.y + dy }; };
  const shift = (view: SheetView, dx: number, dy: number): void => {
    for (const one of [view, ...alongWith([view])]) {
      const size = sizes.get(one), [x, y] = shifts.get(one) ?? [0, 0];
      if (size) sizes.set(one, { ...size, x: size.x + dx, y: size.y + dy }); else shifts.set(one, [x + dx, y + dy]);
    }
  };
  const isTouched = (view: SheetView, inside: readonly SheetView[]): boolean => {
    const before = past?.get(view.id), others = was?.members.get(view.id) ?? [];
    return !before || others.length !== inside.length || others.some(({ id }, i) => id !== inside[i]!.id) || [view, ...inside].some((one) => sizes.has(one) || shifts.has(one) || !isWhereItWas(one, past?.get(one.id)));
  };
  // Those inside come first, for how large they are counts for the others
  const arrange = (view: SheetView): void => {
    if (seen.has(view)) return;
    seen.add(view);
    const inside = members.get(view.id) ?? [];
    for (const one of inside) if (members.has(one.id)) arrange(one);
    const own = (items.get(view.id) ?? []).filter((one) => !isLine(one)), isRow = structureOf(view) === 'list' && own.length > 0;
    if (!isContainer(view) || Math.abs(view.number('Angle')) > 1e-6 || !isTouched(view, inside)) return;
    const box = boxNow(view), edges = headingEdges(view, page), margin = marginOf(view, page);
    if (isRow) {
      const row = rowOf(own.map(boxNow), insideOf(box, edges), { direction: directionOf(view), align: alignOf(view), spacing: spacingOf(view, page), margin, fits: sizeModeOf(view) === 'fit' });
      if (!isNear(row.room, insideOf(box, edges))) sizes.set(view, outsideOf(row.room, edges));
      for (const [i, one] of own.entries()) { const { x, y } = boxNow(one), [toX, toY] = row.places[i]!; if (Math.abs(toX - x) > 0.01 || Math.abs(toY - y) > 0.01) shift(one, toX - x, toY - y); }
      return;
    }
    const mode = sizeModeOf(view), counted = inside.filter(counts);
    if (mode === 'fixed' || !counted.length) return;
    const needed = outsideOf(counted.map(boxNow).reduce(union), { left: edges.left + margin, top: edges.top + margin, right: edges.right + margin, bottom: edges.bottom + margin }), next = mode === 'fit' ? needed : union(box, needed);
    // What says itself how wide it is stays so
    const isSet = (name: 'Width' | 'Height'): boolean => isLocked(view, name) || isGuarded(view, name), size = { ...next, ...(isSet('Width') && { x: box.x, width: box.width }), ...(isSet('Height') && { y: box.y, height: box.height }) };
    if (!isNear(size, box)) sizes.set(view, size);
  };
  for (const id of members.keys()) arrange(sheets.get(id)!);
  for (const view of sizes.keys()) shifts.delete(view);
  return [...shifted(shifts, page, at), ...[...sizes].flatMap(([view, box]) => { const place = placeIn(sheets.contents, view.id); return place ? [{ path: [...at, ...place], frame: { ...frameOf(view, page), ...box } }] : []; })];
}
const isNear = (a: Rect, b: Rect): boolean => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01;

export interface RowOptions { readonly direction: ListDirection; readonly align: 0 | 1 | 2; readonly spacing: number; readonly margin: number; readonly fits?: boolean }
// Boxes in a row that begins where the room does, and the room as large as it has to be for them. The side that the row
// comes from stays where it is.
export function rowOf(boxes: readonly Rect[], room: Rect, { direction, align, spacing, margin, fits = false }: RowOptions): { readonly room: Rect; readonly places: readonly (readonly [x: number, y: number])[] } {
  const isAcross = direction === 'right' || direction === 'left', isBack = direction === 'left' || direction === 'up', [along, over] = isAcross ? ['width', 'height'] as const : ['height', 'width'] as const;
  const long = boxes.reduce((sum, box) => sum + box[along], 0) + spacing * Math.max(0, boxes.length - 1) + 2 * margin, needed = Math.max(0, ...boxes.map((box) => box[over])) + 2 * margin, wide = fits ? needed : Math.max(room[over], needed);
  const start = (isAcross ? room.x : room.y) + (isBack ? room[along] - long : 0), side = isAcross ? room.y : room.x;
  let next = isBack ? start + long - margin : start + margin;
  const places = boxes.map((box): readonly [number, number] => {
    const at = isBack ? next - box[along] : next, beside = side + margin + (wide - 2 * margin - box[over]) * align / 2;
    next = isBack ? at - spacing : at + box[along] + spacing;
    return isAcross ? [at, beside] : [beside, at];
  });
  return { room: isAcross ? { x: start, y: side, width: long, height: wide } : { x: side, y: start, width: wide, height: long }, places };
}
export { evenly };

// ---- callouts ----

const middleOf = ({ x, y, width, height }: Rect): readonly [number, number] => [x + width / 2, y + height / 2];
const POINTS_TO = userCell('msvSDTargetIntersection'), HANDLE = 'Association';

// Where a line has its text, or else half way between its ends.
function middleOn(view: SheetView, page: PageSize): readonly [number, number] {
  if (!isLine(view) || !view.hasRow('Control', 'TextPosition')) return middleOf(boxOf(view, page));
  return pointOnPage(toPage(view, { x: view.number(placeOf('X', 'Control', 'TextPosition')), y: view.number(placeOf('Y', 'Control', 'TextPosition')) }), page);
}

export function pointCallouts(draft: Draft<VisioDocument>, before: VisioDocument): boolean {
  let any = false;
  for (const { at, page, sheets, past } of changedPages(draft, before)) {
    const size = sizeOf(draft.document, page);
    for (const id of standingOn(sheets).callouts.keys()) for (const callout of calloutsOf(sheets.get(id)!)) {
      const target = targetOf(callout), place = placeIn(page, callout.id);
      if (!target || !place || (isWhereItWas(callout, past?.get(callout.id)) && isWhereItWas(target, past?.get(target.id)))) continue;
      const from = middleOf(boxOf(callout, size)), to = middleOn(target, size), meeting = isLine(target) ? to : meets(edgeOf(target, size), from, to) ?? to, point = pointInDrawing(meeting, size), inside = fromPage(callout, point), path = [...at, ...place];
      const put = (cell: ReturnType<typeof placeOf>, value: number | string, unit?: string): void => {
        const { formula, cell: now } = callout.find(cell) ?? {};
        if (formula !== undefined && cell !== POINTS_TO) return;
        if (typeof value === 'number' ? Math.abs(callout.number(cell) - value) < 1e-6 && now : now?.value === value) return;
        putCell(draft, path, cell, { value, ...(unit !== undefined && { unit, formula: String(value) }) });
        any = true;
      };
      if (callout.hasRow('User', 'msvSDTargetIntersection')) put(POINTS_TO, cellValue({ x: rounded(point.x), y: rounded(point.y) }, 'PNT'), 'PNT');
      if (callout.hasRow('Control', HANDLE)) { put(placeOf('X', 'Control', HANDLE), rounded(inside.x)); put(placeOf('Y', 'Control', HANDLE), rounded(inside.y)); }
    }
  }
  return any;
}

// ---- groups ----

const INTO = [RELATION.containers, RELATION.list] as const;
// A shape in a group is no longer itself in the containers that the group is in.
export function leaving(shape: VisioShape, among: ReadonlySet<string>): VisioShape {
  const relations = relationsIn(shape.cells['Relationships']);
  if (!INTO.some((kind) => relations.get(kind)?.length)) return shape;
  return { ...shape, cells: { ...shape.cells, Relationships: related(new Map([...relations].map(([kind, ids]) => [kind, INTO.some((one) => one === kind) ? ids.filter((id) => among.has(id)) : ids]))) } };
}

// What all of these are in, `to` are in as well.
export function passOn(draft: Draft<VisioDocument>, page: Path, from: readonly VisioShape[], to: readonly string[]): void {
  const all = from.map((shape) => relationsIn(shape.cells['Relationships'])), [first] = all, isInAll = (id: string): boolean => all.every((one) => INTO.some((kind) => one.get(kind)?.includes(id)));
  const shared = first ? INTO.flatMap((kind) => (first.get(kind) ?? []).filter((id) => isInAll(id) && pathTo(draft.document, page, id)).map((id) => [kind, id] as const)) : [];
  for (const id of shared.length ? to : []) {
    const path = pathTo(draft.document, page, id);
    if (!path) continue;
    const relations = new Map(relationsIn(draft.get<Cell>([...path, 'cells', 'Relationships'])));
    for (const [kind, one] of shared) relations.set(kind, [one, ...(relations.get(kind) ?? []).filter((other) => other !== one)]);
    putCell(draft, path, placeOf('Relationships'), related(relations));
  }
}
